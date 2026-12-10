import tempfile
from pathlib import Path
import unittest
import zipfile

import yaml

from workbuddy_skills import REQUIRED, ROOT, package_skill, source_files, validate_skill


class WorkBuddySkillsTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="jacob-workbuddy-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.skill = self.root / "example-skill"
        self.skill.mkdir()
        self.data = {field: "example" for field in REQUIRED}
        self.data.update(name=self.skill.name, version="1.0.0", examples_zh=["示例"], examples_en=["Example"])
        self.write_definition()

    def write_definition(self, body="# Example\n"):
        (self.skill / "SKILL.md").write_text("---\n" + yaml.safe_dump(self.data, allow_unicode=True)
                                           + "---\n" + body, encoding="utf-8")

    def test_all_project_skills_validate(self):
        skills = list((ROOT / "skills").glob("*/SKILL.md"))
        self.assertEqual(len(skills), 5)
        for source in skills:
            with self.subTest(skill=source.parent.name):
                validate_skill(source.parent)
                self.assertIn(Path("SKILL.md"), source_files(source.parent))

    def test_missing_required_metadata_fails(self):
        for field in REQUIRED:
            with self.subTest(field=field):
                value = self.data.pop(field)
                self.write_definition()
                with self.assertRaises(ValueError):
                    validate_skill(self.skill)
                self.data[field] = value

    def test_examples_must_be_lists_and_names_must_match(self):
        self.data["examples_zh"] = "not a list"
        self.write_definition()
        with self.assertRaises(ValueError):
            validate_skill(self.skill)
        self.data["examples_zh"] = ["示例"]
        self.data["name"] = "different-name"
        self.write_definition()
        with self.assertRaises(ValueError):
            validate_skill(self.skill)

    def test_references_must_exist_and_stay_in_references(self):
        for body in ("@references/missing.md", "@references/../SKILL.md"):
            self.write_definition(body)
            with self.assertRaises(ValueError):
                validate_skill(self.skill)
        (self.skill / "references").mkdir()
        (self.skill / "references" / "guide.md").write_text("Guide")
        self.write_definition("Read @references/guide.md. 中文参考 @references/guide.md。")
        validate_skill(self.skill)

    def test_generated_dependency_loader_needs_a_bundled_manifest_not_node_modules(self):
        self.write_definition('node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs"')
        with self.assertRaises(ValueError):
            validate_skill(self.skill)
        (self.skill / "scripts").mkdir()
        (self.skill / "scripts" / "package.json").write_text('{"dependencies":{"tsx":"4.20.6"}}')
        validate_skill(self.skill)

    def test_declared_script_must_exist(self):
        self.write_definition('bun "$SKILL_DIR/scripts/main.ts"')
        with self.assertRaises(ValueError):
            validate_skill(self.skill)
        (self.skill / "scripts").mkdir()
        (self.skill / "scripts" / "main.ts").write_text("console.log('example');")
        validate_skill(self.skill)

    def test_zip_keeps_single_skill_root_and_omits_runtime_files(self):
        for name in ("scripts/main.ts", "scripts/node_modules/dependency.js", "EXTEND.md",
                     ".env", ".env.local", "storageState.json", "cookies.json",
                     ".auth/secret.json", ".env-data/secrets/credentials", "references/guide.md", "LICENSE"):
            file = self.skill / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("fixture")
        destination = package_skill(self.skill, self.root / "output")
        with zipfile.ZipFile(destination) as archive:
            self.assertEqual(set(archive.namelist()), {
                "example-skill/SKILL.md", "example-skill/scripts/main.ts",
                "example-skill/references/guide.md", "example-skill/LICENSE"})
            self.assertIsNone(archive.testzip())

    def test_symlinks_and_output_inside_skill_are_rejected(self):
        (self.skill / "outside").symlink_to(self.root)
        with self.assertRaises(ValueError):
            source_files(self.skill)
        (self.skill / "outside").unlink()
        with self.assertRaises(ValueError):
            package_skill(self.skill, self.skill / "output")

    def test_archives_are_reproducible_and_existing_outputs_are_preserved(self):
        one = package_skill(self.skill, self.root / "one")
        two = package_skill(self.skill, self.root / "two")
        self.assertEqual(one.read_bytes(), two.read_bytes())
        with self.assertRaises(ValueError):
            package_skill(self.skill, one.parent)
        self.assertEqual(one.read_bytes(), two.read_bytes())


if __name__ == "__main__":
    unittest.main()
