use crate::skills::segment;
use anyhow::{ensure, Context, Result};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
};
use zip::ZipArchive;

pub const MAX_ENTRIES: usize = 20_000;

pub fn extract(path: &Path, dir: &Path, mut limit: u64) -> Result<()> {
    let mut zip = ZipArchive::new(File::open(path)?)?;
    ensure!(zip.len() <= MAX_ENTRIES, "BACKUP_TOO_LARGE");
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        let mut target = dir.to_path_buf();
        for part in f.name().trim_end_matches(['/', '\\']).split(['/', '\\']) {
            target.push(segment(part).context("BACKUP_ARCHIVE_UNSAFE")?);
        }
        ensure!(target != dir && !f.is_symlink(), "BACKUP_ARCHIVE_UNSAFE");
        if f.is_dir() {
            fs::create_dir_all(target)?;
            continue;
        }
        ensure!(f.size() <= limit, "BACKUP_TOO_LARGE");
        fs::create_dir_all(target.parent().context("BACKUP_INVALID")?)?;
        let bytes = io::copy(
            &mut f.by_ref().take(limit + 1),
            &mut File::create_new(target)?,
        )?;
        limit = limit.checked_sub(bytes).context("BACKUP_TOO_LARGE")?;
    }
    Ok(())
}
