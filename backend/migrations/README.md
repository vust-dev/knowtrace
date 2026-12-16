# SQLite migrations

SQLx embeds numbered SQL files in the server. Add a new file such as
`0002_add_index.sql` for each schema change. Keep applied files immutable
because SQLx verifies their checksums at startup.

The v0.1.0 baseline creates all tables, indexes and views in an empty
database. Earlier development databases have different migration checksums.
Export the instance using the original server, then restore the export into
a fresh data directory. Do not copy migration records between databases.

Use `cargo run --locked -- migrate` to apply pending migrations without
starting the HTTP listener. Set `KNOWTRACE_DATA` to choose the directory.
