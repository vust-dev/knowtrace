use clap::{Parser, Subcommand};
use shadow_rs::{formatcp, shadow};
use std::path::PathBuf;

shadow!(build);

pub const COMMIT: &str = match option_env!("KNOWTRACE_BUILD_COMMIT") {
    Some(hash) if !hash.is_empty() => hash,
    _ if !build::SHORT_COMMIT.is_empty() => build::SHORT_COMMIT,
    _ => "unknown",
};

const VERSION_INFO: &str = formatcp!(
    "{}\ncommit_hash: {}\nbuild_time: {}\nrustc: {}\ntarget: {}",
    build::PKG_VERSION,
    COMMIT,
    build::BUILD_TIME,
    build::RUST_VERSION,
    build::BUILD_TARGET
);

#[derive(Parser)]
#[command(
    name = "KnowTrace",
    bin_name = "knowtrace",
    version = VERSION_INFO,
    about = "Self-hosted project knowledge base. Run without a command to start the server."
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Subcommand)]
pub enum Command {
    /// Check the running server at KNOWTRACE_BIND
    Health,
    /// Apply database migrations and exit
    Migrate,
    /// Back up the database and files to a new directory
    Backup { directory: PathBuf },
    /// Restore a snapshot to a new data directory while the server is stopped
    Restore { directory: PathBuf },
}
