use clap::Parser;
use guihtop::{
    Monitor, MonitorOptions,
    web::{WebOptions, WebServer},
};

#[derive(Parser)]
#[command(about = "guiHTOP headless monitoring service")]
struct Options {
    #[command(flatten)]
    monitor: MonitorOptions,
    #[command(flatten)]
    web: WebOptions,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let options = Options::parse();
    let monitor = Monitor::start(options.monitor)?;
    let mut web = WebServer::new(monitor, options.web)?;
    let address = web.start().await?;
    println!("guiHTOP web dashboard listening on http://{address}");
    shutdown().await?;
    web.stop().await;
    Ok(())
}

async fn shutdown() -> std::io::Result<()> {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result,
            _ = term.recv() => Ok(()),
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await
}
