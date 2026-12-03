use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{write::GzEncoder, Compression};
use std::fs;
use std::io::{self, Write};
use std::path::Path;

fn bundle_yarn_cli() -> io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let source = root.join("../node_modules/yarn/lib/cli.js");
    let target = root.join("../artifacts/dockyard-yarn/cli.js");
    println!("cargo:rerun-if-changed={}", source.display());
    println!("cargo:rerun-if-changed={}", target.display());
    let mut gzip = GzEncoder::new(Vec::new(), Compression::best());
    gzip.write_all(&fs::read(source)?)?;
    let data = STANDARD.encode(gzip.finish()?);
    // 保留原始 Yarn 字节和 CommonJS 入口行为。只有 Node 执行离线备用 CLI 时才解压。
    let wrapper = format!(
        "var data = '{data}';\n\
         var bytes = Buffer.from ? Buffer.from(data, 'base64') : new Buffer(data, 'base64');\n\
         module._compile(require('zlib').gunzipSync(bytes).toString('utf8'), __filename);\n"
    );
    if fs::read(&target).ok().as_deref() != Some(wrapper.as_bytes()) {
        fs::create_dir_all(root.join("../artifacts/dockyard-yarn"))?;
        let temporary = target.with_file_name(format!("cli-{}.tmp", std::process::id()));
        fs::write(&temporary, wrapper)?;
        fs::rename(temporary, target)?;
    }
    Ok(())
}

fn main() {
    bundle_yarn_cli().expect("无法打包离线 Yarn，请先执行 pnpm install");
    tauri_build::build()
}
