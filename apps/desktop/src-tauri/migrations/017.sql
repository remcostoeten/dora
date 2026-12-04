-- Migration 017: Add the Microsoft SQL Server database type.
-- SQL Server is a new engine (id 10) spoken over TDS. Without this row the
-- `database_types` LEFT JOIN in connection loading yields NULL, COALESCE falls
-- back to 'postgres', and a stored SQL Server connection is mis-decoded.

INSERT OR IGNORE INTO database_types (id, name) VALUES
  (10, 'mssql');
