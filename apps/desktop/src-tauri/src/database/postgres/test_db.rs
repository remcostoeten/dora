use std::time::Duration;

use pgtemp::PgTempDB;
use tokio_postgres::{Client, NoTls};

const CONNECT_ATTEMPTS: u32 = 100;
const CONNECT_RETRY_DELAY: Duration = Duration::from_millis(100);

/// @name start_temp_postgres
/// @description Starts a throwaway Postgres server and returns it with a connected client.
/// pgtemp only waits 100 ms after spawning the server, so on a busy machine the first
/// connect is refused. This retries until the server accepts connections.
/// @example
/// let (_db, client) = start_temp_postgres().await;
/// client.batch_execute("SELECT 1").await.unwrap();
pub async fn start_temp_postgres() -> (PgTempDB, Client) {
    let db = PgTempDB::async_new().await;
    let uri = db.connection_uri();
    let mut attempt = 1;
    loop {
        match tokio_postgres::connect(&uri, NoTls).await {
            Ok((client, connection)) => {
                tokio::task::spawn(async move {
                    if let Err(e) = connection.await {
                        eprintln!("Connection error: {}", e);
                    }
                });
                return (db, client);
            }
            Err(_) if attempt < CONNECT_ATTEMPTS => {
                attempt += 1;
                tokio::time::sleep(CONNECT_RETRY_DELAY).await;
            }
            Err(e) => panic!("temp Postgres did not accept connections: {e}"),
        }
    }
}
