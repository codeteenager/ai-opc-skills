import tempfile
from pathlib import Path
import re
import unittest
import zipfile

import yaml

from workbuddy_skills import REQUIRED, ROOT, package_skill, source_files, validate_skill, validate_workbuddy_layout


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
        self.assertTrue(skills, "No project skills discovered")
        for source in skills:
            with self.subTest(skill=source.parent.name):
                validate_skill(source.parent)
                self.assertIn(Path("SKILL.md"), source_files(source.parent))

    def test_workbuddy_layout_rejects_nested_resources_but_ignores_runtime_data(self):
        file = self.skill / "scripts" / "lib" / "helper.ts"
        file.parent.mkdir(parents=True)
        file.write_text("export const value = 1;")
        with self.assertRaises(ValueError):
            validate_workbuddy_layout(self.skill)
        file.unlink()
        runtime = self.skill / "scripts" / "node_modules" / "dependency" / "index.js"
        runtime.parent.mkdir(parents=True)
        runtime.write_text("ignored")
        validate_workbuddy_layout(self.skill)

    def test_wechat_zip_has_upload_compatible_layout_and_resolvable_local_imports(self):
        skill = ROOT / "skills" / "jacob-post-to-wechat"
        validate_workbuddy_layout(skill)
        destination = package_skill(skill, self.root / "wechat-output")
        with zipfile.ZipFile(destination) as archive:
            self.assertIsNone(archive.testzip())
            names = set(archive.namelist())
            self.assertTrue(all(len(Path(name).parts) <= 3 for name in names))
            self.assertIn(f"{skill.name}/references/first-time-setup.md", names)
            self.assertIn(f"{skill.name}/scripts/chrome-cdp-LICENSE", names)
            for name in names:
                if not name.endswith(".ts"):
                    continue
                content = archive.read(name).decode("utf-8")
                for imported in re.findall(r"(?:from\\s*|import\\s*)['\"](\\.[^'\"]+)['\"]", content):
                    self.assertIn((Path(name).parent / imported).as_posix(), names)

    def test_all_project_skills_use_jacob_identity(self):
        for source in (ROOT / "skills").glob("*/SKILL.md"):
            with self.subTest(skill=source.parent.name):
                data = validate_skill(source.parent)
                self.assertEqual(data["author"], "Jacob")
                for field in ("author", "maintainer"):
                    metadata = data.get("metadata", {})
                    if field in metadata:
                        self.assertEqual(metadata[field], "Jacob")

    def test_csdn_package_uses_requested_market_display_names(self):
        skill = ROOT / "skills" / "jacob-post-to-csdn"
        destination = package_skill(skill, self.root / "csdn-output")
        with zipfile.ZipFile(destination) as archive:
            content = archive.read(f"{skill.name}/SKILL.md").decode("utf-8")
            data = yaml.safe_load(content.split("---", 2)[1])
            self.assertEqual(data["display_name"], "CSDN 发布助手")
            self.assertEqual(data["display_name_en"], "CSDN Publishing Assistant")
            self.assertEqual(data["name"], "jacob-post-to-csdn")
            self.assertEqual(data["author"], "Jacob")

    def test_all_packages_use_unbranded_non_draft_display_names(self):
        for source in (ROOT / "skills").glob("*/SKILL.md"):
            skill = source.parent
            with self.subTest(skill=skill.name):
                expected = validate_skill(skill)
                destination = package_skill(skill, self.root / "market-output")
                with zipfile.ZipFile(destination) as archive:
                    self.assertIsNone(archive.testzip())
                    content = archive.read(f"{skill.name}/SKILL.md").decode("utf-8")
                    data = yaml.safe_load(content.split("---", 2)[1])
                    for field in ("display_name", "display_name_en"):
                        self.assertEqual(data[field], expected[field])
                        self.assertNotRegex(data[field], r"(?i)Jacob|草稿|draft")
                    self.assertEqual(data["name"], skill.name)
                    self.assertEqual(data["author"], "Jacob")

    def test_jike_package_bundles_agent_browser_workflow_without_runtime_data(self):
        skill = ROOT / "skills" / "jacob-post-to-jike"
        destination = package_skill(skill, self.root / "jike-output")
        with zipfile.ZipFile(destination) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(set(archive.namelist()), {
                f"{skill.name}/{file.as_posix()}" for file in source_files(skill)})
            for file in ("scripts/agent-browser.ts", "scripts/post.ts", "scripts/ensure-login.ts",
                         "scripts/verify-post.ts", "scripts/package-lock.json",
                         "references/setup.md", "references/posting.md"):
                self.assertIn(f"{skill.name}/{file}", archive.namelist())
            self.assertFalse(any("node_modules" in name or name.endswith("storageState.json")
                                 for name in archive.namelist()))

    def test_xhs_presets_resolve_to_bundled_styles_layouts_and_palettes(self):
        skill = ROOT / "skills" / "jacob-xhs-images"
        refs = skill / "references"
        styles = {file.stem for file in (refs / "presets").glob("*.md")}
        palettes = {file.stem for file in (refs / "palettes").glob("*.md")}
        self.assertEqual(styles, {
            "cute", "fresh", "warm", "bold", "minimal", "retro", "pop",
            "notion", "chalkboard", "study-notes", "screen-print", "sketch-notes"})
        self.assertEqual(palettes, {"macaron", "warm", "neon"})
        layouts = {"sparse", "balanced", "dense", "list", "comparison", "flow", "mindmap", "quadrant"}
        canvas = (refs / "elements" / "canvas.md").read_text()
        for layout in layouts:
            self.assertRegex(canvas, rf"(?m)^\| {layout} \|")
        combinations = re.findall(
            r"(?m)^\| `([^`]+)` \| `([^`]+)` \| `([^`]+)` \|(?: `([^`]+)`)? \|$",
            (refs / "style-presets.md").read_text())
        self.assertEqual(len(combinations), 26)
        self.assertEqual(len({item[0] for item in combinations}), 26)
        for preset, style, layout, palette in combinations:
            with self.subTest(preset=preset):
                self.assertIn(style, styles)
                self.assertIn(layout, layouts)
                if palette:
                    self.assertIn(palette, palettes)

    def test_xhs_package_keeps_all_reference_resources(self):
        skill = ROOT / "skills" / "jacob-xhs-images"
        destination = package_skill(skill, self.root / "xhs-output")
        with zipfile.ZipFile(destination) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(set(archive.namelist()), {
                f"{skill.name}/{path.as_posix()}" for path in source_files(skill)})
            self.assertIn(f"{skill.name}/references/image-generation.md", archive.namelist())
            self.assertNotIn(f"{skill.name}/references/codex-imagegen.md", archive.namelist())

    def test_xhs_writing_skills_package_independently_with_jacob_metadata(self):
        for name in ("jacob-xhs-writer", "jacob-xhs-title"):
            with self.subTest(skill=name):
                skill = ROOT / "skills" / name
                data = validate_skill(skill)
                self.assertEqual(data["author"], "Jacob")
                self.assertEqual(data["metadata"]["maintainer"], "Jacob")
                self.assertEqual(data["metadata"]["homepage"],
                                 "https://github.com/codeteenager/ai-opc-skills")
                destination = package_skill(skill, self.root / name)
                with zipfile.ZipFile(destination) as archive:
                    self.assertIsNone(archive.testzip())
                    self.assertEqual(set(archive.namelist()), {f"{name}/SKILL.md"})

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
