use std::collections::{BTreeSet, HashMap, HashSet};

use tiberius::Row;

use super::{connect::parse_connection_string, mssql_error, SharedMssqlClient};
use crate::{
    database::{
        metadata::DatabaseMetadata,
        types::{ColumnInfo, DatabaseSchema, ForeignKeyInfo, IndexInfo, TableInfo},
    },
    Error,
};

const INTROSPECTION_BATCH: &str = "
SELECT s.name, o.name, c.name, ty.name, CAST(c.max_length AS INT), CAST(c.precision AS INT),
       CAST(c.scale AS INT), c.is_nullable, c.is_identity, OBJECT_DEFINITION(c.default_object_id)
FROM sys.objects o
JOIN sys.schemas s ON s.schema_id = o.schema_id
JOIN sys.columns c ON c.object_id = o.object_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0
ORDER BY s.name, o.name, c.column_id;

SELECT s.name, o.name, i.name, i.is_unique, i.is_primary_key, c.name
FROM sys.indexes i
JOIN sys.objects o ON o.object_id = i.object_id
JOIN sys.schemas s ON s.schema_id = o.schema_id
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
WHERE o.type = 'U' AND o.is_ms_shipped = 0 AND i.name IS NOT NULL AND ic.is_included_column = 0
ORDER BY s.name, o.name, i.name, ic.key_ordinal;

SELECT ps.name, po.name, pc.name, rs.name, ro.name, rc.name
FROM sys.foreign_key_columns fkc
JOIN sys.objects po ON po.object_id = fkc.parent_object_id
JOIN sys.schemas ps ON ps.schema_id = po.schema_id
JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
JOIN sys.objects ro ON ro.object_id = fkc.referenced_object_id
JOIN sys.schemas rs ON rs.schema_id = ro.schema_id
JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id;

SELECT s.name, o.name, CAST(SUM(p.rows) AS BIGINT)
FROM sys.partitions p
JOIN sys.objects o ON o.object_id = p.object_id
JOIN sys.schemas s ON s.schema_id = o.schema_id
WHERE o.type = 'U' AND o.is_ms_shipped = 0 AND p.index_id IN (0, 1)
GROUP BY s.name, o.name;

SELECT name FROM sys.schemas
WHERE schema_id < 16384 AND name NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest');
";

const METADATA_BATCH: &str = "
SELECT DB_NAME(),
       CAST((SELECT SUM(CAST(size AS BIGINT)) FROM sys.database_files) * 8192 AS BIGINT),
       CAST(DATEDIFF_BIG(MILLISECOND, '1970-01-01', (SELECT create_date FROM sys.databases WHERE database_id = DB_ID())) AS BIGINT),
       (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0),
       CAST((SELECT SUM(p.rows) FROM sys.partitions p JOIN sys.tables t ON t.object_id = p.object_id
             WHERE t.is_ms_shipped = 0 AND p.index_id IN (0, 1)) AS BIGINT);
";

fn text(row: &Row, idx: usize) -> String {
    row.try_get::<&str, _>(idx)
        .ok()
        .flatten()
        .unwrap_or_default()
        .to_string()
}

fn int(row: &Row, idx: usize) -> i32 {
    row.try_get::<i32, _>(idx)
        .ok()
        .flatten()
        .unwrap_or_default()
}

fn flag(row: &Row, idx: usize) -> bool {
    row.try_get::<bool, _>(idx)
        .ok()
        .flatten()
        .unwrap_or_default()
}

/// @name format_column_type
/// @description Renders a column's declared type the way SSMS shows it, with
/// length, precision or scale where the type takes one.
///
/// @example
/// assert_eq!(format_column_type("nvarchar", -1, 0, 0), "nvarchar(max)");
pub fn format_column_type(type_name: &str, max_length: i32, precision: i32, scale: i32) -> String {
    let lower = type_name.to_ascii_lowercase();
    match lower.as_str() {
        "varchar" | "char" | "varbinary" | "binary" => {
            if max_length < 0 {
                format!("{}(max)", lower)
            } else {
                format!("{}({})", lower, max_length)
            }
        }
        "nvarchar" | "nchar" => {
            if max_length < 0 {
                format!("{}(max)", lower)
            } else {
                format!("{}({})", lower, max_length / 2)
            }
        }
        "decimal" | "numeric" => format!("{}({},{})", lower, precision, scale),
        "datetime2" | "time" | "datetimeoffset" => format!("{}({})", lower, scale),
        _ => lower,
    }
}

/// @name get_database_schema
/// @description Introspects every user table and view across all schemas of
/// the connected database (dbo and custom schemas) in one round trip.
///
/// @example
/// let schema = get_database_schema(&client).await?;
pub async fn get_database_schema(client: &SharedMssqlClient) -> Result<DatabaseSchema, Error> {
    let results = {
        let mut client = client.lock().await;
        let results = client
            .simple_query(INTROSPECTION_BATCH)
            .await
            .map_err(|e| mssql_error("schema introspection failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("schema introspection failed", e))?;
        results
    };

    let mut sets = results.into_iter();
    let column_rows = sets.next().unwrap_or_default();
    let index_rows = sets.next().unwrap_or_default();
    let fk_rows = sets.next().unwrap_or_default();
    let count_rows = sets.next().unwrap_or_default();
    let schema_rows = sets.next().unwrap_or_default();

    let mut fk_map: HashMap<(String, String, String), ForeignKeyInfo> = HashMap::new();
    for row in &fk_rows {
        fk_map.insert(
            (text(row, 0), text(row, 1), text(row, 2)),
            ForeignKeyInfo {
                referenced_schema: text(row, 3),
                referenced_table: text(row, 4),
                referenced_column: text(row, 5),
            },
        );
    }

    let mut index_order: Vec<(String, String, String)> = Vec::new();
    let mut index_builder: HashMap<(String, String, String), IndexInfo> = HashMap::new();
    for row in &index_rows {
        let key = (text(row, 0), text(row, 1), text(row, 2));
        let entry = index_builder.entry(key.clone()).or_insert_with(|| {
            index_order.push(key.clone());
            IndexInfo {
                name: key.2.clone(),
                column_names: Vec::new(),
                is_unique: flag(row, 3),
                is_primary: flag(row, 4),
            }
        });
        entry.column_names.push(text(row, 5));
    }

    let mut index_map: HashMap<(String, String), Vec<IndexInfo>> = HashMap::new();
    for key in index_order {
        if let Some(index) = index_builder.remove(&key) {
            index_map.entry((key.0, key.1)).or_default().push(index);
        }
    }

    let count_map: HashMap<(String, String), u64> = count_rows
        .iter()
        .map(|row| {
            let count = row
                .try_get::<i64, _>(2)
                .ok()
                .flatten()
                .unwrap_or_default()
                .max(0) as u64;
            ((text(row, 0), text(row, 1)), count)
        })
        .collect();

    let mut table_order: Vec<(String, String)> = Vec::new();
    let mut tables: HashMap<(String, String), TableInfo> = HashMap::new();
    let mut schemas: BTreeSet<String> = schema_rows.iter().map(|row| text(row, 0)).collect();
    let mut unique_columns: HashSet<String> = HashSet::new();

    for row in &column_rows {
        let schema = text(row, 0);
        let table = text(row, 1);
        let column = text(row, 2);
        let key = (schema.clone(), table.clone());

        let table_info = tables.entry(key.clone()).or_insert_with(|| {
            table_order.push(key.clone());
            let indexes = index_map.remove(&key).unwrap_or_default();
            let primary_key_columns = indexes
                .iter()
                .find(|index| index.is_primary)
                .map(|index| index.column_names.clone())
                .unwrap_or_default();
            TableInfo {
                name: table.clone(),
                schema: schema.clone(),
                columns: Vec::new(),
                primary_key_columns,
                indexes,
                row_count_estimate: count_map.get(&key).copied(),
            }
        });

        let is_primary_key = table_info.primary_key_columns.contains(&column);
        let foreign_key = fk_map
            .get(&(schema.clone(), table.clone(), column.clone()))
            .cloned();

        schemas.insert(schema);
        unique_columns.insert(column.clone());
        table_info.columns.push(ColumnInfo {
            name: column,
            data_type: format_column_type(&text(row, 3), int(row, 4), int(row, 5), int(row, 6)),
            is_nullable: flag(row, 7),
            default_value: row.try_get::<&str, _>(9).ok().flatten().map(str::to_string),
            is_primary_key,
            is_auto_increment: flag(row, 8),
            foreign_key,
            allowed_values: None,
        });
    }

    Ok(DatabaseSchema {
        tables: table_order
            .into_iter()
            .filter_map(|key| tables.remove(&key))
            .collect(),
        schemas: schemas.into_iter().collect(),
        unique_columns: unique_columns.into_iter().collect(),
    })
}

/// @name get_metadata
/// @description Database name, allocated size, creation time and table and
/// row totals for the connected SQL Server database. Falls back to what the
/// connection string says when a catalog query is not permitted.
///
/// @example
/// let meta = get_metadata(&client, connection_string).await?;
pub async fn get_metadata(
    client: &SharedMssqlClient,
    connection_string: &str,
) -> Result<DatabaseMetadata, Error> {
    let params = parse_connection_string(connection_string).ok();
    let mut metadata = DatabaseMetadata {
        size_bytes: 0,
        created_at: None,
        last_updated: None,
        row_count_total: 0,
        table_count: 0,
        host: params.as_ref().map(|p| p.host.clone()).unwrap_or_default(),
        database_name: params.and_then(|p| p.database),
    };

    let row = {
        let mut client = client.lock().await;
        let row = match client.simple_query(METADATA_BATCH).await {
            Ok(stream) => stream.into_row().await,
            Err(e) => Err(e),
        };
        row
    };

    match row {
        Ok(Some(row)) => {
            if let Some(name) = row.try_get::<&str, _>(0).ok().flatten() {
                metadata.database_name = Some(name.to_string());
            }
            metadata.size_bytes = row
                .try_get::<i64, _>(1)
                .ok()
                .flatten()
                .unwrap_or_default()
                .max(0) as u64;
            metadata.created_at = row.try_get::<i64, _>(2).ok().flatten();
            metadata.table_count = row
                .try_get::<i32, _>(3)
                .ok()
                .flatten()
                .unwrap_or_default()
                .max(0) as u32;
            metadata.row_count_total = row
                .try_get::<i64, _>(4)
                .ok()
                .flatten()
                .unwrap_or_default()
                .max(0) as u64;
        }
        Ok(None) => {}
        Err(e) => log::warn!("Failed to query SQL Server metadata: {}", e),
    }

    Ok(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_types_like_ssms() {
        assert_eq!(format_column_type("nvarchar", -1, 0, 0), "nvarchar(max)");
        assert_eq!(format_column_type("nvarchar", 100, 0, 0), "nvarchar(50)");
        assert_eq!(format_column_type("varbinary", 16, 0, 0), "varbinary(16)");
        assert_eq!(format_column_type("decimal", 9, 18, 2), "decimal(18,2)");
        assert_eq!(format_column_type("datetime2", 8, 27, 7), "datetime2(7)");
        assert_eq!(
            format_column_type("uniqueidentifier", 16, 0, 0),
            "uniqueidentifier"
        );
        assert_eq!(format_column_type("MONEY", 8, 19, 4), "money");
    }
}
