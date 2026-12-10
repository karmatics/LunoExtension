const fsNode = require('fs');
const pathNode = require('path');
const cryptoNode = require('crypto');

class LunoExtensionStager {
  static sha10(filePath) {
    return cryptoNode.createHash('sha1').update(fsNode.readFileSync(filePath)).digest('hex').slice(0, 10);
  }

  static loadManifest(extDir) {
    const cfgPath = pathNode.join(extDir, 'luno.json');
    if (!fsNode.existsSync(cfgPath)) throw new Error(`Missing ${cfgPath}`);
    return JSON.parse(fsNode.readFileSync(cfgPath, 'utf8'));
  }

  static stage(webRoot, extDir) {
    const cfg = this.loadManifest(extDir);
    const map = Array.isArray(cfg.stageMap) ? cfg.stageMap : [];
    const copied = [];
    const skipped = [];
    const missingRequired = [];

    for (const entry of map) {
      const src = pathNode.join(webRoot, entry.from);
      const dst = pathNode.join(extDir, entry.to);
      if (!fsNode.existsSync(src)) {
        if (entry.optional) skipped.push(entry.from);
        else missingRequired.push(entry.from);
        continue;
      }
      fsNode.mkdirSync(pathNode.dirname(dst), { recursive: true });
      fsNode.copyFileSync(src, dst);
      copied.push({ from: entry.from, to: entry.to, hash: this.sha10(dst) });
    }

    return {
      ok: missingRequired.length === 0,
      extDir,
      stagedCount: copied.length,
      skippedOptional: skipped,
      missingRequired,
      copied
    };
  }

  static clean(extDir) {
    const cfg = this.loadManifest(extDir);
    const stageDir = pathNode.join(extDir, cfg.stageDir || 'vendor');
    if (!fsNode.existsSync(stageDir)) {
      return { ok: true, cleaned: false, stageDir };
    }
    fsNode.rmSync(stageDir, { recursive: true, force: true });
    return { ok: true, cleaned: true, stageDir };
  }
}

if (typeof globalThis !== 'undefined') globalThis.LunoExtensionStager = LunoExtensionStager;
if (typeof module !== 'undefined' && module.exports) module.exports = LunoExtensionStager;

if (typeof require !== 'undefined' && require.main === module) {
  const extDir = pathNode.resolve(__dirname, '..');
  const webRoot = pathNode.resolve(extDir, '..');
  const isClean = process.argv.includes('--clean');
  const res = isClean ? LunoExtensionStager.clean(extDir) : LunoExtensionStager.stage(webRoot, extDir);
  console.log(JSON.stringify(res, null, 2));
}