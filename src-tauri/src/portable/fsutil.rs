//! Filesystem primitives shared by every module that writes to the portable folder.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

const RETRY_DELAYS_MS: &[u64] = &[10, 25, 50, 100, 200, 400, 750];

/// True when `err` is a transient Windows sharing or antivirus scan lock (`ERROR_ACCESS_DENIED` = 5
/// or `ERROR_SHARING_VIOLATION` = 32) commonly triggered by Windows Defender or Search Indexer
/// right after a file handle closes.
pub fn is_transient_win_lock(err: &io::Error) -> bool {
    matches!(err.raw_os_error(), Some(5 | 32))
}

fn clear_readonly(path: &Path) {
    if let Ok(md) = fs::symlink_metadata(path) {
        let mut perms = md.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        if perms.readonly() {
            perms.set_readonly(false);
            let _ = fs::set_permissions(path, perms);
        }
    }
}

fn wide_null(p: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    p.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn to_abs_verbatim(p: &Path) -> PathBuf {
    if p.is_absolute() {
        crate::system::to_verbatim_win32(p)
    } else {
        let abs = std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf());
        crate::system::to_verbatim_win32(&abs)
    }
}

fn verbatim_wide_null(p: &Path) -> Vec<u16> {
    wide_null(&to_abs_verbatim(p))
}

fn strip_verbatim_win32(path: &Path) -> PathBuf {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    let wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    const BS: u16 = b'\\' as u16;
    const SL: u16 = b'/' as u16;
    const Q: u16 = b'?' as u16;

    if wide.len() >= 8
        && wide[..4] == [BS, BS, Q, BS]
        && (wide[4] == u16::from(b'U') || wide[4] == u16::from(b'u'))
        && (wide[5] == u16::from(b'N') || wide[5] == u16::from(b'n'))
        && (wide[6] == u16::from(b'C') || wide[6] == u16::from(b'c'))
        && wide[7] == BS
    {
        let mut out = Vec::with_capacity(wide.len() - 6);
        out.extend_from_slice(&[BS, BS]);
        out.extend_from_slice(&wide[8..]);
        return PathBuf::from(OsString::from_wide(&out));
    }

    if wide.len() >= 7
        && wide[..4] == [BS, BS, Q, BS]
        && u8::try_from(wide[4]).is_ok_and(|b| b.is_ascii_alphabetic())
        && wide[5] == u16::from(b':')
        && (wide[6] == BS || wide[6] == SL)
    {
        return PathBuf::from(OsString::from_wide(&wide[4..]));
    }

    path.to_path_buf()
}

fn has_verbatim_prefix(path: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    const BS: u16 = b'\\' as u16;
    const Q: u16 = b'?' as u16;
    let mut it = path.as_os_str().encode_wide();
    matches!(
        (it.next(), it.next(), it.next(), it.next()),
        (Some(BS), Some(BS), Some(Q), Some(BS))
    )
}

/// Queries Win32 `GetShortPathNameW` (via an extended-length verbatim path) and returns the
/// stripped non-verbatim `8.3` short path whenever Windows provides one distinct from `path`.
pub fn short_path_if_available(path: &Path) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

    let stripped = strip_verbatim_win32(path);
    let in_wide = verbatim_wide_null(path);
    // SAFETY: `in_wide` is NUL-terminated UTF-16; a null output buffer with length 0 queries
    // the required buffer size in UTF-16 code units (including terminating NUL).
    let needed = unsafe { GetShortPathNameW(in_wide.as_ptr(), std::ptr::null_mut(), 0) };
    if needed == 0 {
        return None;
    }
    let mut buf = vec![0u16; (needed as usize) + 1];
    // SAFETY: `in_wide` and `buf` are valid for the duration of the call.
    let written =
        unsafe { GetShortPathNameW(in_wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
    if written == 0 || (written as usize) >= buf.len() {
        return None;
    }
    let raw_short = PathBuf::from(OsString::from_wide(&buf[..written as usize]));
    let short_clean = strip_verbatim_win32(&raw_short);
    if !short_clean.as_os_str().is_empty()
        && short_clean != stripped
        && !has_verbatim_prefix(&short_clean)
    {
        Some(short_clean)
    } else {
        None
    }
}

/// Normalizes `path` for child processes (`CreateProcessW` `current_dir`, Java 8, and Forge CLI
/// arguments) that reject `\\?\` verbatim prefixes: strips `\\?\UNC\server\share...` and
/// `\\?\<drive>:\...`, and when the stripped UTF-16 length is `>= 248`, queries Win32
/// `GetShortPathNameW` via `to_verbatim_win32` and returns the shorter `8.3` non-verbatim path if
/// available.
pub fn child_compatible_path(path: &Path) -> PathBuf {
    use std::os::windows::ffi::OsStrExt;

    let stripped = strip_verbatim_win32(path);
    let stripped_len = stripped.as_os_str().encode_wide().count();
    if stripped_len >= 248 {
        if let Some(short_clean) = short_path_if_available(path) {
            if short_clean.as_os_str().encode_wide().count() < stripped_len {
                return short_clean;
            }
        }
    }
    stripped
}

/// Atomically renames `src` over `dst` using extended-length verbatim Win32 paths and a custom
/// transient-lock retry schedule (`ERROR_ACCESS_DENIED` = 5, `ERROR_SHARING_VIOLATION` = 32).
pub fn rename_with_delays(src: &Path, dst: &Path, delays_ms: &[u64]) -> io::Result<()> {
    let mut attempt = 0usize;
    let src_w = verbatim_wide_null(src);
    let dst_w = verbatim_wide_null(dst);
    loop {
        let res = {
            use windows_sys::Win32::Storage::FileSystem::{
                MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
            };
            // SAFETY: Both buffers are NUL-terminated verbatim UTF-16 and outlive the call.
            let ok = unsafe {
                MoveFileExW(
                    src_w.as_ptr(),
                    dst_w.as_ptr(),
                    MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
                )
            };
            if ok != 0 {
                Ok(())
            } else {
                Err(io::Error::last_os_error())
            }
        };
        match res {
            Ok(()) => return Ok(()),
            Err(e) if is_transient_win_lock(&e) && attempt < delays_ms.len() => {
                std::thread::sleep(Duration::from_millis(delays_ms[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

/// Atomically renames `src` over `dst` (flushing directory metadata with `MOVEFILE_WRITE_THROUGH` on
/// Windows) and retries transient Windows Defender / Indexer locks (`os error 5` and `32`).
pub fn rename_with_retry(src: &Path, dst: &Path) -> io::Result<()> {
    rename_with_delays(src, dst, RETRY_DELAYS_MS)
}

/// Moves `src` to `dst` ONLY if `dst` does not already exist (no `MOVEFILE_REPLACE_EXISTING`),
/// retrying transient scan locks on `src`. Never overwrites an existing backup.
pub fn move_new_no_replace(src: &Path, dst: &Path) -> io::Result<()> {
    let mut attempt = 0usize;
    let src_w = verbatim_wide_null(src);
    let dst_w = verbatim_wide_null(dst);
    loop {
        let res = {
            use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
            // SAFETY: Both buffers are NUL-terminated verbatim UTF-16 and outlive the call.
            let ok = unsafe { MoveFileExW(src_w.as_ptr(), dst_w.as_ptr(), MOVEFILE_WRITE_THROUGH) };
            if ok != 0 {
                Ok(())
            } else {
                Err(io::Error::last_os_error())
            }
        };
        match res {
            Ok(()) => return Ok(()),
            Err(e)
                if e.kind() == io::ErrorKind::AlreadyExists
                    || matches!(e.raw_os_error(), Some(80 | 183)) =>
            {
                return Err(io::Error::new(io::ErrorKind::AlreadyExists, e));
            }
            Err(e) if is_transient_win_lock(&e) && attempt < RETRY_DELAYS_MS.len() => {
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

/// Removes a file, retrying transient Windows Defender / Indexer locks. Missing files succeed.
pub fn remove_file_with_retry(path: &Path) -> io::Result<()> {
    let mut attempt = 0usize;
    loop {
        match fs::remove_file(path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) if is_transient_win_lock(&e) && attempt < RETRY_DELAYS_MS.len() => {
                clear_readonly(path);
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

/// Removes a directory tree (refusing top-level reparse points), retrying transient Windows locks.
pub fn remove_dir_all_with_retry(path: &Path) -> io::Result<()> {
    let mut attempt = 0usize;
    loop {
        match is_link(path) {
            Ok(true) => {
                return Err(io::Error::other("refusing to remove link directory"));
            }
            Ok(false) => break,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) if is_transient_win_lock(&e) && attempt < RETRY_DELAYS_MS.len() => {
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
    let mut attempt = 0usize;
    loop {
        match fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) if is_transient_win_lock(&e) && attempt < RETRY_DELAYS_MS.len() => {
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

/// Reads a file up to `max_bytes`, failing before allocating multi-gigabyte buffers on corrupt or
/// hostile inputs and retrying transient sharing violations on Windows.
pub fn read_bounded(path: &Path, max_bytes: u64) -> io::Result<Vec<u8>> {
    let mut attempt = 0usize;
    let file = loop {
        match File::open(path) {
            Ok(f) => break f,
            Err(e) if is_transient_win_lock(&e) && attempt < RETRY_DELAYS_MS.len() => {
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    };
    let len = file.metadata()?.len();
    if len > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("file exceeds maximum size ({len} > {max_bytes} bytes)"),
        ));
    }
    let cap = usize::try_from(len).unwrap_or(0);
    let mut out = Vec::with_capacity(cap);
    file.take(max_bytes.saturating_add(1))
        .read_to_end(&mut out)?;
    if out.len() as u64 > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "file grew past maximum size while reading",
        ));
    }
    Ok(out)
}

fn volume_root_wide_null(root_anc: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    let clean = strip_verbatim_win32(root_anc);
    let mut wide: Vec<u16> = clean
        .as_os_str()
        .encode_wide()
        .map(|ch| {
            if ch == u16::from(b'/') {
                u16::from(b'\\')
            } else {
                ch
            }
        })
        .collect();
    if !wide.is_empty() && wide.last().copied() != Some(u16::from(b'\\')) {
        wide.push(u16::from(b'\\'));
    }
    wide.push(0);
    wide
}

/// Allocation unit (cluster size) in bytes for the volume holding `path`, clamped to a sane
/// `4 KiB..=1 MiB` range. Matters on exFAT USB drives with 128–256 KiB clusters.
pub fn cluster_size_bytes(path: &Path) -> u64 {
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceW;
    let verbatim = to_abs_verbatim(path);
    let mut dir: &Path = &verbatim;
    while !dir.exists() {
        let Some(p) = dir.parent() else {
            return 4096;
        };
        dir = p;
    }
    let root_anc = dir.ancestors().last().unwrap_or(dir);
    let wide = volume_root_wide_null(root_anc);
    let mut spc = 0u32;
    let mut bps = 0u32;
    let mut free_c = 0u32;
    let mut total_c = 0u32;
    // SAFETY: `wide` is NUL-terminated (with a trailing `\` on UNC roots) and all out pointers are valid scalars.
    let ok =
        unsafe { GetDiskFreeSpaceW(wide.as_ptr(), &mut spc, &mut bps, &mut free_c, &mut total_c) };
    if ok != 0 && spc > 0 && bps > 0 {
        return (u64::from(spc) * u64::from(bps)).clamp(4096, 1024 * 1024);
    }
    4096
}

fn check_not_link_if_exists(p: &Path) -> io::Result<bool> {
    match is_link(p) {
        Ok(true) => Err(io::Error::other("refusing to atomic_write through a link")),
        Ok(false) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn reject_existing_ancestor_links(dir: &Path) -> io::Result<()> {
    let mut ancestors: Vec<&Path> = dir.ancestors().filter(|p| p.parent().is_some()).collect();
    ancestors.reverse();
    for anc in ancestors {
        if !check_not_link_if_exists(anc)? {
            break;
        }
    }
    Ok(())
}

/// Writes `bytes` to `path` so readers only ever see the old or the new content, never a
/// torn file. Matters on USB sticks that can be pulled mid-write.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("path has no parent"))?;
    reject_existing_ancestor_links(parent)?;
    if !parent.as_os_str().is_empty() {
        fs::create_dir_all(parent)?;
        reject_existing_ancestor_links(parent)?;
    }
    check_not_link_if_exists(path)?;
    let mut tmp_name = path.file_name().unwrap_or_default().to_os_string();
    let mut nonce = [0u8; 6];
    getrandom::fill(&mut nonce).map_err(|e| io::Error::other(e.to_string()))?;
    tmp_name.push(format!(".{}.tmp", hex::encode(nonce)));
    let tmp = parent.join(tmp_name);

    let result = (|| {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?; // flush to the device, not just the OS cache
        drop(f);
        rename_with_retry(&tmp, path)
    })();
    if result.is_err() {
        let _ = remove_file_with_retry(&tmp);
    }
    result
}

/// True if `p` is a symlink, junction or any other reparse point.
pub fn is_link(p: &Path) -> io::Result<bool> {
    let md = fs::symlink_metadata(p)?;
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    Ok(md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
}

pub(crate) fn strip_prefix_portable(target: &Path, base: &Path) -> Option<PathBuf> {
    if let Ok(rest) = target.strip_prefix(base) {
        return Some(rest.to_path_buf());
    }
    let mut t_comps = target.components();
    for b_comp in base.components() {
        let t_comp = t_comps.next()?;
        let eq = b_comp
            .as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case(&t_comp.as_os_str().to_string_lossy());
        if !eq {
            return None;
        }
    }
    let mut out = PathBuf::new();
    for rem in t_comps {
        out.push(rem.as_os_str());
    }
    Some(out)
}

/// Fails if `base` itself or any existing component between `base` and `target` is a link.
/// Defends against a hostile archive (or a stray NTFS junction on the stick) redirecting writes
/// outside the root.
pub fn reject_links_between(base: &Path, target: &Path) -> io::Result<()> {
    match is_link(base) {
        Ok(true) => {
            return Err(io::Error::other(
                "refusing to follow link at base directory",
            ))
        }
        Ok(false) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let rest = strip_prefix_portable(target, base)
        .ok_or_else(|| io::Error::other("target is outside the base directory"))?;
    let mut cur = base.to_path_buf();
    for comp in rest.components() {
        match comp {
            Component::Normal(c) => cur.push(c),
            _ => return Err(io::Error::other("unexpected path component")),
        }
        match is_link(&cur) {
            Ok(true) => return Err(io::Error::other("refusing to follow link in relative path")),
            Ok(false) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => break, // nothing deeper exists yet
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Expected {
    Sha1(String),
    Sha256(String),
}

#[derive(Debug, thiserror::Error)]
pub enum VerifyError {
    #[error("io error: {0}")]
    Io(#[from] io::Error),
    #[error("size mismatch: expected {expected} bytes, got {actual}")]
    Size { expected: u64, actual: u64 },
    #[error("hash mismatch")]
    Hash,
}

fn digest_reader<D: sha2::digest::Digest>(mut reader: impl Read) -> io::Result<(String, u64)> {
    let mut d = D::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        d.update(&buf[..n]);
    }
    Ok((hex::encode(d.finalize()), total))
}

/// Streams `reader` through the expected digest. Hex comparison is case-insensitive.
pub fn verify_reader(
    reader: impl Read,
    expected: &Expected,
    size: Option<u64>,
) -> Result<(), VerifyError> {
    let ((actual, total), want) = match expected {
        Expected::Sha1(h) => (digest_reader::<sha1::Sha1>(reader)?, h),
        Expected::Sha256(h) => (digest_reader::<sha2::Sha256>(reader)?, h),
    };
    if let Some(expected_size) = size {
        if expected_size != total {
            return Err(VerifyError::Size {
                expected: expected_size,
                actual: total,
            });
        }
    }
    if !actual.eq_ignore_ascii_case(want) {
        return Err(VerifyError::Hash);
    }
    Ok(())
}

/// SHA-256 of a file as lowercase hex, streamed.
pub fn sha256_hex(path: &Path) -> io::Result<String> {
    Ok(digest_reader::<sha2::Sha256>(File::open(path)?)?.0)
}

pub fn verify_file(path: &Path, expected: &Expected, size: Option<u64>) -> Result<(), VerifyError> {
    verify_reader(File::open(path)?, expected, size)
}

/// Moves a fully downloaded temp file into place, but only if it matches the expected
/// size/hash. On mismatch the temp file is deleted and nothing at `dest` changes.
pub fn install_verified(
    tmp: &Path,
    dest: &Path,
    expected: &Expected,
    size: Option<u64>,
) -> Result<(), VerifyError> {
    if let Err(e) = verify_file(tmp, expected, size) {
        let _ = remove_file_with_retry(tmp);
        return Err(e);
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    rename_with_retry(tmp, dest)?;
    Ok(())
}

/// Moves a damaged file out of the way without ever overwriting an earlier backup: the first
/// choice is `<name>.corrupt`, then `<name>.corrupt-<unix time>`, then the same with a counter.
/// Returns where the file went. Nothing is deleted.
pub fn quarantine_corrupt(path: &Path) -> io::Result<PathBuf> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::other("path has no file name"))?
        .to_string_lossy()
        .into_owned();
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let mut candidates = vec![format!("{name}.corrupt"), format!("{name}.corrupt-{stamp}")];
    candidates.extend((1..1000).map(|n| format!("{name}.corrupt-{stamp}-{n}")));
    for candidate in candidates {
        let target = dir.join(candidate);
        match move_new_no_replace(path, &target) {
            Ok(()) => return Ok(target),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::other("too many corrupt backups"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELLO_SHA256: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    const HELLO_SHA1: &str = "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d";

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("sub").join("f.json");
        atomic_write(&p, b"one").unwrap();
        atomic_write(&p, b"two").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"two");
        let names: Vec<_> = fs::read_dir(p.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 1);
    }

    #[test]
    fn quarantine_keeps_every_damaged_copy() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("settings.json");
        let mut seen = Vec::new();
        for n in 0..3 {
            fs::write(&p, format!("bad {n}")).unwrap();
            let moved = quarantine_corrupt(&p).unwrap();
            assert!(!p.exists());
            assert_eq!(fs::read_to_string(&moved).unwrap(), format!("bad {n}"));
            seen.push(moved);
        }
        seen.sort();
        seen.dedup();
        assert_eq!(seen.len(), 3, "no backup overwrote another");
        assert!(d.path().join("settings.json.corrupt").is_file());
    }

    #[test]
    fn read_bounded_enforces_ceiling() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("big.bin");
        fs::write(&p, b"1234567890").unwrap();
        assert_eq!(read_bounded(&p, 10).unwrap(), b"1234567890");
        assert!(read_bounded(&p, 9).is_err());
    }

    #[test]
    fn verifies_hashes_and_sizes() {
        let hello = b"hello";
        assert!(verify_reader(&hello[..], &Expected::Sha256(HELLO_SHA256.into()), Some(5)).is_ok());
        assert!(
            verify_reader(&hello[..], &Expected::Sha1(HELLO_SHA1.to_uppercase()), None).is_ok()
        );
        assert!(matches!(
            verify_reader(&hello[..], &Expected::Sha256(HELLO_SHA256.into()), Some(6)),
            Err(VerifyError::Size { .. })
        ));
        assert!(matches!(
            verify_reader(&b"hellp"[..], &Expected::Sha256(HELLO_SHA256.into()), None),
            Err(VerifyError::Hash)
        ));
    }

    #[test]
    fn install_verified_rejects_and_cleans_up() {
        let d = tempfile::tempdir().unwrap();
        let tmp = d.path().join("dl.tmp");
        let dest = d.path().join("out").join("file.bin");
        fs::write(&tmp, b"tampered").unwrap();
        assert!(
            install_verified(&tmp, &dest, &Expected::Sha256(HELLO_SHA256.into()), None).is_err()
        );
        assert!(!tmp.exists() && !dest.exists());
        fs::write(&tmp, b"hello").unwrap();
        install_verified(&tmp, &dest, &Expected::Sha256(HELLO_SHA256.into()), Some(5)).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"hello");
    }

    #[cfg(windows)]
    fn create_junction(link: &Path, target: &Path) {
        let out = std::process::Command::new("cmd")
            .arg("/C")
            .arg("mklink")
            .arg("/J")
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "mklink /J failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    #[cfg(windows)]
    #[test]
    fn atomic_write_refuses_ancestor_junction_before_creating_dirs() {
        let d = tempfile::tempdir().unwrap();
        let outside = d.path().join("outside");
        fs::create_dir(&outside).unwrap();
        let link = d.path().join("link");
        create_junction(&link, &outside);

        let target = link.join("nested").join("deeper").join("f.json");
        assert!(atomic_write(&target, b"nope").is_err());
        assert!(
            !outside.join("nested").exists(),
            "atomic_write must not create directories through an ancestor link"
        );
    }

    #[cfg(windows)]
    #[test]
    fn remove_dir_all_with_retry_refuses_junction_and_allows_missing() {
        let d = tempfile::tempdir().unwrap();
        let outside = d.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"keep").unwrap();
        let link = d.path().join("link");
        create_junction(&link, &outside);

        let err = remove_dir_all_with_retry(&link).unwrap_err();
        let root_str = d.path().to_string_lossy();
        assert!(
            !err.to_string().contains(root_str.as_ref()),
            "link error must not leak raw path: {err}"
        );
        assert!(outside.join("keep.txt").is_file());
        assert!(remove_dir_all_with_retry(&d.path().join("missing")).is_ok());

        let write_err = atomic_write(&link.join("f.json"), b"nope").unwrap_err();
        assert!(!write_err.to_string().contains(root_str.as_ref()));
        let between_err = reject_links_between(d.path(), &link.join("f.json")).unwrap_err();
        assert!(!between_err.to_string().contains(root_str.as_ref()));
    }

    #[test]
    fn long_paths_past_max_path_support_rename_move_quarantine_and_cluster_size() {
        let d = tempfile::tempdir().unwrap();
        let seg = "maven_nested_segment_".to_owned() + &"x".repeat(35);
        let mut deep_dir = d.path().to_path_buf();
        for _ in 0..6 {
            deep_dir.push(&seg);
        }
        assert!(deep_dir.as_os_str().len() > 290);
        fs::create_dir_all(&deep_dir).unwrap();

        let part = deep_dir.join("library-1.21.4-client.jar.part");
        let final_jar = deep_dir.join("library-1.21.4-client.jar");
        fs::write(&part, b"jar-bytes").unwrap();
        rename_with_retry(&part, &final_jar).unwrap();
        assert_eq!(fs::read(&final_jar).unwrap(), b"jar-bytes");

        let quarantined = quarantine_corrupt(&final_jar).unwrap();
        assert!(!final_jar.exists());
        assert_eq!(fs::read(&quarantined).unwrap(), b"jar-bytes");

        let json_path = deep_dir.join("manifest.json");
        atomic_write(&json_path, b"{}").unwrap();
        assert_eq!(fs::read(&json_path).unwrap(), b"{}");

        let cluster = cluster_size_bytes(&deep_dir.join("not-created-yet"));
        assert!((4096..=1024 * 1024).contains(&cluster));

        let _ = remove_dir_all_with_retry(&d.path().join(&seg));
    }

    #[test]
    fn child_compatible_path_strips_verbatim_and_never_emits_extended_prefix() {
        assert_eq!(
            child_compatible_path(Path::new(r"\\?\D:\Games\Clade")),
            PathBuf::from(r"D:\Games\Clade")
        );
        assert_eq!(
            child_compatible_path(Path::new(r"\\?\UNC\nas\share\Clade")),
            PathBuf::from(r"\\nas\share\Clade")
        );
        assert_eq!(
            child_compatible_path(Path::new(r"\\?\unc\nas\share\Clade")),
            PathBuf::from(r"\\nas\share\Clade")
        );

        let d = tempfile::tempdir().unwrap();
        let seg = "long_instance_folder_".to_owned() + &"a".repeat(35);
        let mut deep = d.path().to_path_buf();
        for _ in 0..6 {
            deep.push(&seg);
        }
        fs::create_dir_all(&deep).unwrap();
        let verbatim_deep = crate::system::to_verbatim_win32(&deep);
        let compat = child_compatible_path(&verbatim_deep);
        assert!(
            !compat.to_string_lossy().starts_with(r"\\?\"),
            "child_compatible_path must never return verbatim prefix: {}",
            compat.display()
        );
        assert!(compat.is_dir());
        let _ = remove_dir_all_with_retry(&d.path().join(&seg));
    }

    #[test]
    fn volume_root_wide_null_appends_trailing_backslash_for_unc_and_drive_roots() {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;

        let decode = |w: Vec<u16>| {
            OsString::from_wide(&w[..w.len() - 1])
                .to_string_lossy()
                .into_owned()
        };
        assert_eq!(
            decode(volume_root_wide_null(Path::new(r"\\server\share"))),
            r"\\server\share\"
        );
        assert_eq!(
            decode(volume_root_wide_null(Path::new(r"\\server\share\"))),
            r"\\server\share\"
        );
        assert_eq!(
            decode(volume_root_wide_null(Path::new(r"\\?\UNC\server\share"))),
            r"\\server\share\"
        );
        assert_eq!(decode(volume_root_wide_null(Path::new(r"D:\"))), r"D:\");
    }
}
