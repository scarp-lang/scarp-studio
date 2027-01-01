//! Studio's metadata-only check for the manifest that Scarp will select.

use std::{
    fs,
    io::{self, ErrorKind},
    path::Path,
};

const PREFERRED: &str = "scarp.project";
const LEGACY: &str = "Scarp.project";

pub(super) fn require_project_manifest(root: &Path) -> Result<(), String> {
    validate_manifest(|name| {
        fs::symlink_metadata(root.join(name)).map(|metadata| metadata.file_type().is_file())
    })
}

// Scarp chooses the legacy spelling only when the lower-case file is absent,
// not when the preferred path is a directory, link, or unreadable. File
// contents and project traversal remain the CLI's responsibility.
fn validate_manifest(mut probe: impl FnMut(&str) -> io::Result<bool>) -> Result<(), String> {
    for name in [PREFERRED, LEGACY] {
        match probe(name) {
            Ok(true) => return Ok(()),
            Ok(false) => {
                return Err(format!(
                    "The selected project manifest {name} must be a regular file, not a directory or symlink."
                ))
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!("Could not inspect the project manifest {name}: {error}"))
            }
        }
    }
    Err(
        "No scarp.project or legacy Scarp.project manifest found. Choose the Scarp project root."
            .into(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn evaluate(
        preferred: io::Result<bool>,
        legacy: io::Result<bool>,
    ) -> (Vec<String>, Result<(), String>) {
        let responses = RefCell::new([Some(preferred), Some(legacy)]);
        let mut calls = Vec::new();
        let result = validate_manifest(|name| {
            calls.push(name.to_owned());
            responses.borrow_mut()[usize::from(name == LEGACY)]
                .take()
                .unwrap()
        });
        (calls, result)
    }

    #[test]
    fn modern_regular_manifest_wins_without_legacy_lookup() {
        assert_eq!(
            evaluate(Ok(true), Err(ErrorKind::PermissionDenied.into())),
            (vec![PREFERRED.into()], Ok(()))
        );
    }

    #[test]
    fn only_absent_preferred_manifest_allows_legacy_lookup() {
        assert_eq!(
            evaluate(Err(ErrorKind::NotFound.into()), Ok(true)),
            (vec![PREFERRED.into(), LEGACY.into()], Ok(()))
        );
    }

    #[test]
    fn preferred_directory_is_not_disguised_by_regular_legacy_manifest() {
        let (calls, result) = evaluate(Ok(false), Ok(true));
        assert_eq!(calls, [PREFERRED]);
        assert!(result.unwrap_err().contains("must be a regular file"));
    }

    #[test]
    fn preferred_io_error_keeps_operation_and_does_not_fall_through() {
        let (calls, result) = evaluate(Err(ErrorKind::PermissionDenied.into()), Ok(true));
        assert_eq!(calls, [PREFERRED]);
        assert!(result
            .unwrap_err()
            .starts_with("Could not inspect the project manifest scarp.project:"));
    }

    #[test]
    fn missing_and_nonregular_legacy_have_distinct_errors() {
        let (calls, missing) = evaluate(
            Err(ErrorKind::NotFound.into()),
            Err(ErrorKind::NotFound.into()),
        );
        assert_eq!(calls, [PREFERRED, LEGACY]);
        assert!(missing.unwrap_err().starts_with("No scarp.project"));
        let (calls, nonregular) = evaluate(Err(ErrorKind::NotFound.into()), Ok(false));
        assert_eq!(calls, [PREFERRED, LEGACY]);
        assert!(nonregular
            .unwrap_err()
            .contains("manifest Scarp.project must be a regular file"));
    }
}
