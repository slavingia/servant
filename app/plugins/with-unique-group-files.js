// expo-widgets and expo-sharing each add an "Info.plist" to their own Xcode group. The xcode
// library reuses a file reference with the same path, so both groups end up pointing at one
// reference and Xcode refuses to open the project ("is a member of more than one group"). This
// gives every group after the first its own copy of the reference. Mods of one kind run
// newest-first, so this plugin sits BEFORE "expo-widgets" in app.json to run after both.
const { withXcodeProject } = require("expo/config-plugins");

function uniqueGroupFiles(project) {
  const objects = project.hash.project.objects;
  const groups = objects.PBXGroup || {};
  const refs = objects.PBXFileReference || {};
  const seen = new Set();
  let fixed = 0;
  for (const key of Object.keys(groups)) {
    const group = groups[key];
    if (!group || typeof group !== "object" || !Array.isArray(group.children)) continue;
    group.children = group.children.map(child => {
      if (!refs[child.value]) return child;
      if (!seen.has(child.value)) {
        seen.add(child.value);
        return child;
      }
      const id = project.generateUuid();
      refs[id] = { ...refs[child.value] };
      refs[`${id}_comment`] = refs[`${child.value}_comment`] ?? child.comment;
      fixed += 1;
      return { value: id, comment: child.comment };
    });
  }
  return fixed;
}

const withUniqueGroupFiles = config => withXcodeProject(config, cfg => {
  uniqueGroupFiles(cfg.modResults);
  return cfg;
});
module.exports = withUniqueGroupFiles;
module.exports.uniqueGroupFiles = uniqueGroupFiles;
