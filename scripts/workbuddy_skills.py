#!/usr/bin/env python3
"""Validate WorkBuddy skill definitions and package each skill independently."""
import argparse
import os
from pathlib import Path
import re
import stat
import tempfile
import zipfile

try:
    import yaml
except ImportError:
    raise SystemExit("Install packaging dependencies: python3 -m pip install -r scripts/requirements-dev.txt")

ROOT = Path(__file__).resolve().parent.parent
REQUIRED = ("name", "display_name", "display_name_en", "description",
            "description_zh", "description_en", "version", "author")
EXCLUDED_DIRS = {"node_modules", ".git", ".jacob-skills", ".auth",
                 "__pycache__", ".pytest_cache", ".DS_Store"}
EXCLUDED_FILES = {"EXTEND.md", "storageState.json", "cookies.json",
                  "state.json", "jike-state.json", ".DS_Store"}


def distributable(relative: Path) -> bool:
    """Never package installed dependencies, local preferences, or login data."""
    return not (
        any(part in EXCLUDED_DIRS or part.startswith(".env") for part in relative.parts)
        or relative.name in EXCLUDED_FILES
        or relative.name.startswith(".env")
        or relative.suffix.lower() in {".log", ".pyc", ".pem", ".key", ".p12"}
        or re.fullmatch(r"(?:login|qr)(?:[-_].*)?\.png", relative.name, re.I)
    )


def source_files(skill: Path) -> list[Path]:
    if skill.is_symlink():
        raise ValueError(f"Skill directory cannot be a symlink: {skill.name}")
    files = []
    for directory, folders, names in os.walk(skill, followlinks=False):
        folders[:] = sorted(name for name in folders if name not in EXCLUDED_DIRS)
        for name in folders + sorted(names):
            file = Path(directory) / name
            relative = file.relative_to(skill)
            if not distributable(relative):
                continue
            if file.is_symlink():
                raise ValueError(f"Cannot package symlink: {skill.name}/{relative}")
            if file.is_file():
                files.append(relative)
    return sorted(files)


def validate_workbuddy_layout(skill: Path) -> None:
    """The upload service permits skill-root/files or skill-root/directory/files."""
    nested = [file for file in source_files(skill) if len(file.parts) > 2]
    if nested:
        paths = ", ".join(file.as_posix() for file in nested)
        raise ValueError(f"{skill.name}: WorkBuddy allows only root/directory/file; nested paths: {paths}")


def validate_skill(skill: Path) -> dict:
    source = skill / "SKILL.md"
    if not source.is_file() or source.is_symlink():
        raise ValueError(f"{skill.name}: missing regular SKILL.md")
    content = source.read_text(encoding="utf-8")
    match = re.match(r"\A---\r?\n(.*?)\r?\n---(?:\r?\n|$)", content, re.S)
    if not match:
        raise ValueError(f"{skill.name}: missing YAML frontmatter")
    try:
        data = yaml.safe_load(match.group(1))
    except yaml.YAMLError as error:
        raise ValueError(f"{skill.name}: invalid frontmatter YAML") from error
    if not isinstance(data, dict):
        raise ValueError(f"{skill.name}: frontmatter must be an object")
    for field in REQUIRED:
        if not isinstance(data.get(field), str) or not data[field].strip():
            raise ValueError(f"{skill.name}: {field} must be a nonempty string")
    if data["name"] != skill.name or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", data["name"]):
        raise ValueError(f"{skill.name}: name must match the skill directory")
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?", data["version"]):
        raise ValueError(f"{skill.name}: use a version such as 1.0.0")
    for field in ("examples_zh", "examples_en"):
        if field in data and (not isinstance(data[field], list) or not data[field]
                              or any(not isinstance(item, str) or not item.strip() for item in data[field])):
            raise ValueError(f"{skill.name}: {field} must be a nonempty string list")
    if not content[match.end():].strip():
        raise ValueError(f"{skill.name}: missing instruction body")
    references = {reference.rstrip(".") for reference in
                  re.findall(r"@references/([A-Za-z0-9_./-]+)", content[match.end():])}
    for reference in references:
        relative = Path("references") / reference
        target = skill / relative
        if (not target.resolve().is_relative_to((skill / "references").resolve())
                or not target.is_file() or target.is_symlink() or not distributable(relative)):
            raise ValueError(f"{skill.name}: invalid or excluded reference @references/{reference}")
    # Check declared Bash entry points, including paths nested under scripts/lib.
    for script in re.findall(r"\$SKILL_DIR/(scripts/[A-Za-z0-9_./-]+)", content):
        # node_modules is installed from the bundled manifest, not shipped in the ZIP.
        if "node_modules" in Path(script).parts and (skill / "scripts" / "package.json").is_file():
            continue
        target = skill / script
        if (not target.resolve().is_relative_to(skill.resolve()) or not target.exists()
                or target.is_symlink() or not distributable(Path(script))):
            raise ValueError(f"{skill.name}: missing or excluded script {script}")
    return data


def package_skill(skill: Path, output: Path) -> Path:
    data = validate_skill(skill)
    files = source_files(skill)
    if output.resolve().is_relative_to(skill.resolve()):
        raise ValueError("ZIP output must be outside the skill directory")
    output.mkdir(parents=True, exist_ok=True)
    destination = output / f"{data['name']}-{data['version']}.zip"
    if destination.exists() or destination.is_symlink():
        raise ValueError(f"ZIP already exists; choose a new output directory: {destination}")
    # Build completely, then create the final filename without overwriting another run.
    fd, name = tempfile.mkstemp(prefix=".workbuddy-", suffix=".zip.tmp", dir=output)
    os.close(fd)
    temporary = Path(name)
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for relative in files:
                source = skill / relative
                info = zipfile.ZipInfo((Path(skill.name) / relative).as_posix(), (1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = (stat.S_IFREG | stat.S_IMODE(source.stat().st_mode)) << 16
                archive.writestr(info, source.read_bytes())
        os.link(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return destination


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--validate-only", action="store_true", help="Check definitions without writing ZIPs")
    parser.add_argument("--check-layout", action="store_true",
                        help="Also enforce the upload service's root/directory/file layout")
    parser.add_argument("--skill", action="append", help="Select a skill by name; repeatable, default: all")
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "workbuddy")
    args = parser.parse_args()
    skills = sorted(path for path in (ROOT / "skills").iterdir() if path.is_dir() and (path / "SKILL.md").exists())
    if args.skill:
        unknown = set(args.skill) - {skill.name for skill in skills}
        if unknown:
            parser.error(f"Unknown skill(s): {', '.join(sorted(unknown))}")
        skills = [skill for skill in skills if skill.name in args.skill]
    try:
        # Validate every selection before producing any release artifact.
        for skill in skills:
            validate_skill(skill)
            source_files(skill)
            if args.check_layout:
                validate_workbuddy_layout(skill)
        for skill in skills:
            if args.validate_only:
                print(f"[OK] {skill.name}")
            else:
                destination = package_skill(skill, args.output)
                print(f"[ZIP] {destination}")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
