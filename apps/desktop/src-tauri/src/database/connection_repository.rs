use dashmap::DashMap;
use uuid::Uuid;

use crate::{
    database::{
        adapter::{
            adapter_from_client, write_adapter_from_client, BoxedAdapter, BoxedWriteAdapter,
        },
        types::{DatabaseClient, DatabaseConnection},
    },
    AppState, Error,
};

pub trait ConnectionRepository: Send + Sync {
    fn get_client(&self, connection_id: Uuid) -> Result<DatabaseClient, Error>;

    fn get_read_adapter(&self, connection_id: Uuid) -> Result<BoxedAdapter, Error> {
        let client = self.get_client(connection_id)?;
        Ok(adapter_from_client(&client))
    }

    fn get_write_adapter(&self, connection_id: Uuid) -> Result<BoxedWriteAdapter, Error> {
        let client = self.get_client(connection_id)?;
        Ok(write_adapter_from_client(&client))
    }
}

impl ConnectionRepository for AppState {
    fn get_client(&self, connection_id: Uuid) -> Result<DatabaseClient, Error> {
        client_from_map(&self.connections, connection_id)
    }
}

pub struct ConnectionMapRepository<'a> {
    pub connections: &'a DashMap<Uuid, DatabaseConnection>,
}

impl ConnectionRepository for ConnectionMapRepository<'_> {
    fn get_client(&self, connection_id: Uuid) -> Result<DatabaseClient, Error> {
        client_from_map(self.connections, connection_id)
    }
}

fn client_from_map(
    connections: &DashMap<Uuid, DatabaseConnection>,
    connection_id: Uuid,
) -> Result<DatabaseClient, Error> {
    let connection_entry = connections
        .get(&connection_id)
        .ok_or(Error::ConnectionNotFound(connection_id))?;

    connection_entry.value().get_client()
}
