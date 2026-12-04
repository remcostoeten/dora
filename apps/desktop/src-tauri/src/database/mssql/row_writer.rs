use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime, NaiveTime};
use serde_json::Value;
use tiberius::{ColumnData, FromSql};

use crate::database::safe_int::i64_to_json;

const DATETIME_FORMAT: &str = "%Y-%m-%d %H:%M:%S%.f";

fn float_to_json(value: f64) -> Value {
    serde_json::Number::from_f64(value)
        .map(Value::Number)
        .unwrap_or_else(|| Value::String(value.to_string()))
}

fn temporal<'a, T, F>(data: &'a ColumnData<'static>, render: F) -> Value
where
    T: FromSql<'a>,
    F: FnOnce(T) -> String,
{
    match T::from_sql(data) {
        Ok(Some(value)) => Value::String(render(value)),
        Ok(None) => Value::Null,
        Err(e) => {
            log::warn!("SQL Server temporal value could not be decoded: {}", e);
            Value::String(format!("{:?}", data))
        }
    }
}

/// @name column_data_to_json
/// @description Converts one SQL Server cell to the JSON the grid renders.
/// Exact numerics (DECIMAL, NUMERIC) keep their precision as strings, binary
/// values become the shared blob display string, and temporal types render as
/// ISO-like text. No value is ever dropped or turned into NULL.
///
/// @example
/// let json = column_data_to_json(ColumnData::I32(Some(7)));
pub fn column_data_to_json(data: ColumnData<'static>) -> Value {
    match data {
        ColumnData::U8(value) => value.map_or(Value::Null, Value::from),
        ColumnData::I16(value) => value.map_or(Value::Null, Value::from),
        ColumnData::I32(value) => value.map_or(Value::Null, Value::from),
        ColumnData::I64(value) => value.map_or(Value::Null, i64_to_json),
        ColumnData::F32(value) => value.map_or(Value::Null, |v| float_to_json(v as f64)),
        ColumnData::F64(value) => value.map_or(Value::Null, float_to_json),
        ColumnData::Bit(value) => value.map_or(Value::Null, Value::Bool),
        ColumnData::String(value) => value.map_or(Value::Null, |v| Value::String(v.into_owned())),
        ColumnData::Guid(value) => {
            value.map_or(Value::Null, |v| Value::String(v.to_string().to_uppercase()))
        }
        ColumnData::Binary(value) => value.map_or(Value::Null, |bytes| {
            Value::String(crate::database::blob_display::describe_blob(&bytes))
        }),
        ColumnData::Numeric(value) => value.map_or(Value::Null, |v| Value::String(v.to_string())),
        ColumnData::Xml(value) => value.map_or(Value::Null, |v| Value::String(v.to_string())),
        ColumnData::DateTime(_) | ColumnData::SmallDateTime(_) | ColumnData::DateTime2(_) => {
            temporal::<NaiveDateTime, _>(&data, |v| v.format(DATETIME_FORMAT).to_string())
        }
        ColumnData::Date(_) => {
            temporal::<NaiveDate, _>(&data, |v| v.format("%Y-%m-%d").to_string())
        }
        ColumnData::Time(_) => {
            temporal::<NaiveTime, _>(&data, |v| v.format("%H:%M:%S%.f").to_string())
        }
        ColumnData::DateTimeOffset(_) => temporal::<DateTime<FixedOffset>, _>(&data, |v| {
            v.format("%Y-%m-%d %H:%M:%S%.f %:z").to_string()
        }),
    }
}

/// @name row_to_json
/// @description Converts a full row into one JSON value per column, in column
/// order, so every row has exactly one slot per announced column.
///
/// @example
/// let values = row_to_json(row);
pub fn row_to_json(row: tiberius::Row) -> Vec<Value> {
    row.into_iter().map(column_data_to_json).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;

    #[test]
    fn maps_scalars() {
        assert_eq!(
            column_data_to_json(ColumnData::I32(Some(7))),
            Value::from(7)
        );
        assert_eq!(
            column_data_to_json(ColumnData::Bit(Some(true))),
            Value::Bool(true)
        );
        assert_eq!(column_data_to_json(ColumnData::I32(None)), Value::Null);
        assert_eq!(
            column_data_to_json(ColumnData::String(Some(Cow::Borrowed("hi")))),
            Value::from("hi")
        );
    }

    #[test]
    fn keeps_large_integers_exact() {
        assert_eq!(
            column_data_to_json(ColumnData::I64(Some(9_007_199_254_740_993))),
            Value::from("9007199254740993")
        );
    }

    #[test]
    fn renders_guid_uppercase() {
        let id = tiberius::Uuid::parse_str("6f9619ff-8b86-d011-b42d-00c04fc964ff").unwrap();
        assert_eq!(
            column_data_to_json(ColumnData::Guid(Some(id))),
            Value::from("6F9619FF-8B86-D011-B42D-00C04FC964FF")
        );
    }

    #[test]
    fn renders_non_finite_floats_as_text() {
        assert_eq!(
            column_data_to_json(ColumnData::F64(Some(f64::NAN))),
            Value::from("NaN")
        );
    }
}
