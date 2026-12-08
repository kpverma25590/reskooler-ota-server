const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(cors());

const updatesRoot = path.join(__dirname, 'updates');
if (!fs.existsSync(updatesRoot)) {
  fs.mkdirSync(updatesRoot, { recursive: true });
}

app.use('/bundles', express.static(updatesRoot));

function toBase64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

app.get('/', (req, res) => {
  res.json({ status: 'active', service: 'Reskooler Custom OTA Server' });
});

app.get('/api/manifest', (req, res) => {
  const platform = req.headers['expo-platform'] || 'android';
  const runtimeVersion = req.headers['expo-runtime-version'];
  if (!runtimeVersion) return res.status(400).json({ error: 'Missing runtime version' });

  const versionDir = path.join(updatesRoot, runtimeVersion);
  if (!fs.existsSync(versionDir)) return res.status(204).end();

  const releases = fs.readdirSync(versionDir).sort().reverse();
  const latest = releases[0];
  if (!latest) return res.status(204).end();

  const releasePath = path.join(versionDir, latest);
  const metadata = JSON.parse(fs.readFileSync(path.join(releasePath, 'metadata.json'), 'utf8'));
  const expoConfig = JSON.parse(fs.readFileSync(path.join(releasePath, 'expoConfig.json'), 'utf8'));

  const platformMeta = metadata.fileMetadata[platform];
  const baseUrl = `https://api.reskooler.com/bundles/${runtimeVersion}/${latest}`;

  const bundleBuffer = fs.readFileSync(path.join(releasePath, platformMeta.bundle));
  const bundleHash = toBase64Url(crypto.createHash('sha256').update(bundleBuffer).digest());

  const assets = platformMeta.assets.map((asset) => {
    const assetBuffer = fs.readFileSync(path.join(releasePath, asset.path));
    return {
      hash: toBase64Url(crypto.createHash('sha256').update(assetBuffer).digest()),
      key: path.basename(asset.path),
      contentType: asset.ext === 'png' ? 'image/png' : 'application/octet-stream',
      fileExtension: `.${asset.ext}`,
      url: `${baseUrl}/${asset.path}`
    };
  });

  res.setHeader('expo-protocol-version', '0');
  res.setHeader('expo-sfv-version', '0');
  res.setHeader('cache-control', 'private, max-age=0');

  res.json({
    id: crypto.randomUUID(),
    createdAt: new Date(Number(latest)).toISOString(),
    runtimeVersion,
    launchAsset: {
      hash: bundleHash,
      key: path.basename(platformMeta.bundle),
      contentType: 'application/javascript',
      url: `${baseUrl}/${platformMeta.bundle}`
    },
    assets,
    metadata: {},
    extra: { expoClient: expoConfig }
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`OTA Server running on ${PORT}`));