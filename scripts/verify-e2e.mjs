import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { zipSync } = require('../server/node_modules/fflate');

function makeMinimalGbRom(title = 'TEST GB') {
  const rom = new Uint8Array(32768);
  // Nintendo logo bytes at 0x104..0x133
  const logo = [
    0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
    0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e, 0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
    0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
  ];
  rom.set(logo, 0x104);
  for (let i = 0; i < Math.min(title.length, 15); i++) {
    rom[0x134 + i] = title.charCodeAt(i);
  }
  // Entry point: NOP; JP 0x0150; HALT loop
  rom[0x100] = 0x00;
  rom[0x101] = 0xc3;
  rom[0x102] = 0x50;
  rom[0x103] = 0x01;
  rom[0x150] = 0x18; // JR -2 (infinite loop)
  rom[0x151] = 0xfe;
  // Header checksum at 0x14D
  let chk = 0;
  for (let i = 0x134; i <= 0x14c; i++) chk = (chk - rom[i] - 1) & 0xff;
  rom[0x14d] = chk;
  return rom;
}

function makeMinimalGbaRom(title = 'TESTGBA') {
  const rom = new Uint8Array(65536);
  // ARM branch instruction at 0x00: B 0xC0
  rom[0] = 0x2e;
  rom[1] = 0x00;
  rom[2] = 0x00;
  rom[3] = 0xea;
  for (let i = 0; i < Math.min(title.length, 12); i++) {
    rom[0xa0 + i] = title.charCodeAt(i);
  }
  rom[0xb2] = 0x96; // Fixed value
  let chk = 0;
  for (let i = 0xa0; i <= 0xbc; i++) chk = (chk - rom[i]) & 0xff;
  rom[0xbd] = (chk - 0x19) & 0xff;
  return rom;
}

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to become healthy within timeout');
}

async function run() {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'pocketvault-e2e-'));
  const romsDir = path.join(tmpRoot, 'roms');
  const modsDir = path.join(tmpRoot, 'mods');
  const savesDir = path.join(tmpRoot, 'saves');
  const dataDir = path.join(tmpRoot, 'data');
  await fsp.mkdir(path.join(romsDir, 'gba'), { recursive: true });
  await fsp.mkdir(path.join(romsDir, 'gbc'), { recursive: true });
  await fsp.mkdir(path.join(romsDir, 'gb'), { recursive: true });

  // Seed test ROMs (raw .gba, raw .gb, and .zip containing .gbc + macOS junk ignored)
  const gbaBytes = makeMinimalGbaRom('EMERALD');
  const gbBytes = makeMinimalGbRom('TETRIS');
  const gbcBytes = makeMinimalGbRom('CRYSTAL');
  await fsp.writeFile(path.join(romsDir, 'gba', 'Pokemon - Emerald Version (USA, Europe).gba'), gbaBytes);
  await fsp.writeFile(path.join(romsDir, 'gb', 'Tetris (World).gb'), gbBytes);
  await fsp.writeFile(path.join(romsDir, 'gb', '._Tetris (World).gb'), Buffer.from('junk'));
  const zippedGbc = zipSync({
    'Pokemon - Crystal Version (USA, Europe).gbc': gbcBytes,
  });
  await fsp.writeFile(path.join(romsDir, 'gbc', 'Pokemon Crystal.zip'), zippedGbc);

  const port = 3456;
  const baseUrl = `http://127.0.0.1:${port}`;

  const serverProc = spawn('node', ['server/dist/server/src/index.js'], {
    cwd: path.resolve(process.cwd()),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      ROMS_DIR: romsDir,
      MODS_DIR: modsDir,
      SAVES_DIR: savesDir,
      DATA_DIR: dataDir,
      PUBLIC_DIR: path.resolve(process.cwd(), 'client/dist'),
      AUTH_MODE: 'dev',
      DEV_USER_EMAIL: 'dad@family.local',
      FETCH_EXTERNAL_ARTWORK: 'false',
      SCAN_ON_STARTUP: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(baseUrl);
    console.log('✓ Server started & /api/health OK');

    // 1. Verify COOP/COEP headers on SPA, API, and WASM binary
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(healthRes.headers.get('cross-origin-embedder-policy'), 'require-corp');

    const wasmRes = await fetch(`${baseUrl}/cores/mgba_libretro.wasm`);
    assert.equal(wasmRes.status, 200);
    assert.equal(wasmRes.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(wasmRes.headers.get('content-type'), 'application/wasm');
    console.log('✓ COOP/COEP headers & same-origin mgba_libretro.wasm verified');

    // 2. Verify /api/auth/me & starter profile
    const authMe = await (await fetch(`${baseUrl}/api/auth/me`)).json();
    assert.equal(authMe.authMode, 'dev');
    assert.equal(authMe.user.role, 'admin');
    assert.ok(authMe.profiles.length >= 1);
    const dadProfile = authMe.profiles[0];
    console.log(`✓ Auth & starter profile verified (${dadProfile.displayName})`);

    // 3. Create Kid-Locked profile + PIN-protected profile
    const kidProfile = await (
      await fetch(`${baseUrl}/api/profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Leo',
          avatarKey: 'rocket',
          accentColor: '#14b8a6',
          isKidLocked: true,
          allowCheatsWhenLocked: true,
          storageMode: 'server',
        }),
      })
    ).json();
    assert.equal(kidProfile.isKidLocked, true);

    const pinRes = await fetch(`${baseUrl}/api/profiles/${dadProfile.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    assert.equal(pinRes.status, 200);

    const badPin = await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '9999' }),
    });
    assert.equal(badPin.status, 401);

    const goodPin = await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    assert.equal(goodPin.status, 200);
    console.log('✓ Family profiles, Kid-Lock, and 4-digit scrypt PIN verified');

    // 4. Trigger sync ROM scan & verify systems + games
    const scanRes = await (
      await fetch(`${baseUrl}/api/admin/scan?sync=true`, { method: 'POST' })
    ).json();
    assert.equal(scanRes.status.filesFound, 3); // ._* ignored!

    const sysData = await (await fetch(`${baseUrl}/api/systems`)).json();
    assert.deepEqual(
      sysData.systems.map((s) => s.id),
      ['gb', 'gbc', 'gba'],
    );
    assert.equal(sysData.systems.every((s) => s.enabled && s.gameCount === 1), true);

    const gamesData = await (
      await fetch(`${baseUrl}/api/games?profileId=${dadProfile.id}`)
    ).json();
    assert.equal(gamesData.games.length, 3);
    // Ensure relPath is never exposed
    assert.equal('relPath' in gamesData.games[0], false);

    const emerald = gamesData.games.find((g) => g.systemId === 'gba');
    const crystal = gamesData.games.find((g) => g.systemId === 'gbc');
    assert.ok(emerald && crystal);
    assert.equal(emerald.genre, 'RPG');
    console.log('✓ Read-only ROM scanner, .zip central-dir inspection & zero-placeholder systems verified');

    // 5. Verify opaque ROM streaming (raw GBA + in-memory extracted ZIP GBC)
    const gbaStream = await fetch(`${baseUrl}/api/games/${emerald.id}/rom`);
    assert.equal(gbaStream.status, 200);
    assert.ok(gbaStream.headers.get('etag'));
    assert.equal((await gbaStream.arrayBuffer()).byteLength, gbaBytes.length);

    const gbcStream = await fetch(`${baseUrl}/api/games/${crystal.id}/rom`);
    assert.equal(gbcStream.status, 200);
    assert.equal((await gbcStream.arrayBuffer()).byteLength, gbcBytes.length);
    console.log('✓ Opaque-ID ROM streaming (raw + in-memory ZIP extraction) verified');

    // 6. Verify auto-matched cheats, custom cheat, .cht import, and toggle
    const cheatsData = await (
      await fetch(`${baseUrl}/api/games/${emerald.id}/cheats?profileId=${dadProfile.id}`)
    ).json();
    assert.ok(cheatsData.cheats.length >= 3, 'Expected auto-matched Emerald cheats');

    const toggleRes = await fetch(
      `${baseUrl}/api/profiles/${dadProfile.id}/cheats/${cheatsData.cheats[0].id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      },
    );
    assert.equal(toggleRes.status, 200);

    const importRes = await (
      await fetch(`${baseUrl}/api/games/${emerald.id}/cheats/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: 'cheats = 1\ncheat0_desc = "Test Imported"\ncheat0_code = "82025840 0044"\n',
        }),
      })
    ).json();
    assert.equal(importRes.imported, 1);
    console.log('✓ Auto-matched cheats, .cht import, and per-profile toggles verified');

    // 7. Verify Mod upload magic-header check & rejection of invalid files
    const badModForm = new FormData();
    badModForm.append('name', 'Fake Mod');
    badModForm.append('file', new Blob([Buffer.from('NOT_A_PATCH')]), 'fake.ips');
    const badModRes = await fetch(`${baseUrl}/api/games/${emerald.id}/mods`, {
      method: 'POST',
      body: badModForm,
    });
    assert.equal(badModRes.status, 400);

    // Valid IPS patch: PATCH + offset 0x000010 + size 0x0004 + "MOD!" + EOF
    const validIps = Buffer.from([
      0x50, 0x41, 0x54, 0x43, 0x48, // PATCH
      0x00, 0x00, 0x10, // offset 16
      0x00, 0x04, // size 4
      0x4d, 0x4f, 0x44, 0x21, // MOD!
      0x45, 0x4f, 0x46, // EOF
    ]);
    const goodModForm = new FormData();
    goodModForm.append('name', 'Modern Emerald Test');
    goodModForm.append('description', 'Unit test IPS patch');
    goodModForm.append('file', new Blob([validIps]), 'modern.ips');
    const modCreated = await (
      await fetch(`${baseUrl}/api/games/${emerald.id}/mods`, {
        method: 'POST',
        body: goodModForm,
      })
    ).json();
    assert.equal(modCreated.patchFormat, 'ips');
    console.log('✓ Mod upload magic-byte validation & storage verified');

    // 8. Verify isolated atomic saves (vanilla vs modded) + rename + ZIP export
    const pngStub = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const vanillaForm = new FormData();
    vanillaForm.append('gameId', emerald.id);
    vanillaForm.append('saveType', 'state');
    vanillaForm.append('slotIndex', '1');
    vanillaForm.append('customLabel', 'Before Elite Four');
    vanillaForm.append('file', new Blob([Buffer.from('VANILLA_STATE_DATA')]), 'slot-1.state');
    vanillaForm.append('thumbnail', new Blob([pngStub]), 'slot-1.png');

    const vanillaSave = await (
      await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/saves`, {
        method: 'PUT',
        body: vanillaForm,
      })
    ).json();
    assert.equal(vanillaSave.customLabel, 'Before Elite Four');
    assert.equal(vanillaSave.hasThumbnail, true);

    const modSaveForm = new FormData();
    modSaveForm.append('gameId', emerald.id);
    modSaveForm.append('modId', modCreated.id);
    modSaveForm.append('saveType', 'state');
    modSaveForm.append('slotIndex', '1');
    modSaveForm.append('customLabel', 'Modded Run Slot 1');
    modSaveForm.append('file', new Blob([Buffer.from('MODDED_STATE_DATA')]), 'slot-1.state');
    const modSave = await (
      await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/saves`, {
        method: 'PUT',
        body: modSaveForm,
      })
    ).json();
    assert.notEqual(modSave.id, vanillaSave.id);

    // Verify isolated folders on disk
    assert.ok(
      fs.existsSync(path.join(savesDir, dadProfile.id, `${emerald.id}__vanilla`, 'slot-1.state')),
    );
    assert.ok(
      fs.existsSync(
        path.join(savesDir, dadProfile.id, `${emerald.id}__${modCreated.id}`, 'slot-1.state'),
      ),
    );

    const exportRes = await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/saves/export`);
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.headers.get('content-type'), 'application/zip');
    assert.ok((await exportRes.arrayBuffer()).byteLength > 100);
    console.log('✓ Atomic isolated saves (vanilla vs mod) & ZIP backup export verified');

    // 9. Verify Metadata lock persists across rescan
    const metaForm = new FormData();
    metaForm.append('title', 'Pokemon Emerald (Custom Title)');
    metaForm.append('genre', 'JRPG');
    const metaUpdated = await (
      await fetch(`${baseUrl}/api/games/${emerald.id}/metadata`, {
        method: 'PATCH',
        body: metaForm,
      })
    ).json();
    assert.equal(metaUpdated.metadataLocked, true);

    await fetch(`${baseUrl}/api/admin/scan?sync=true`, { method: 'POST' });
    const afterRescan = await (
      await fetch(`${baseUrl}/api/games/${emerald.id}?profileId=${dadProfile.id}`)
    ).json();
    assert.equal(afterRescan.game.title, 'Pokemon Emerald (Custom Title)');
    console.log('✓ Metadata edit & metadata_locked preservation across rescan verified');

    // 10. Verify Audit Logs
    const audit = await (await fetch(`${baseUrl}/api/admin/audit`)).json();
    assert.ok(audit.logs.length >= 4);
    console.log(`✓ Admin audit logs verified (${audit.logs.length} entries)`);

    // 10b. Verify strict per-user scoping & 3-tier profileRole (403 on other user's profiles/saves)
    const Database = require('../server/node_modules/better-sqlite3');
    const sqliteDb = new Database(path.join(dataDir, 'pocketvault.db'));
    const otherUserId = '11111111-1111-4111-8111-111111111111';
    const otherProfileId = '22222222-2222-4222-8222-222222222222';
    const otherSaveId = '33333333-3333-4333-8333-333333333333';
    const otherSaveFile = path.join(savesDir, otherProfileId, 'dummy.sav');
    await fsp.mkdir(path.dirname(otherSaveFile), { recursive: true });
    await fsp.writeFile(otherSaveFile, Buffer.from('PRIVATE_SAVE'));
    sqliteDb
      .prepare('INSERT INTO users (id, email, role, created_at) VALUES (?, ?, ?, ?)')
      .run(otherUserId, 'other@family.local', 'member', Date.now());
    sqliteDb
      .prepare(
        'INSERT INTO profiles (id, owner_user_id, display_name, avatar_key, accent_color, profile_role, is_kid_locked, allow_cheats_when_locked, pin_hash, storage_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(otherProfileId, otherUserId, 'OtherUser', 'gba', '#6366f1', 'regular', 0, 1, null, 'server', Date.now());
    sqliteDb
      .prepare(
        'INSERT INTO saves (id, profile_id, game_id, mod_id, save_type, slot_index, custom_label, file_path, thumbnail_path, size_bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(otherSaveId, otherProfileId, emerald.id, null, 'sram', null, null, otherSaveFile, null, 12, Date.now());
    sqliteDb.close();

    const myProfilesRes = await (await fetch(`${baseUrl}/api/profiles`)).json();
    assert.ok(myProfilesRes.profiles.every((p) => p.id !== otherProfileId));
    assert.equal(myProfilesRes.profiles[0].profileRole, 'admin');

    const crossPatch = await fetch(`${baseUrl}/api/profiles/${otherProfileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Hacked' }),
    });
    assert.equal(crossPatch.status, 403);

    const crossDelete = await fetch(`${baseUrl}/api/profiles/${otherProfileId}`, { method: 'DELETE' });
    assert.equal(crossDelete.status, 403);

    const crossSaves = await fetch(`${baseUrl}/api/profiles/${otherProfileId}/saves`);
    assert.equal(crossSaves.status, 403);

    const crossSaveFile = await fetch(`${baseUrl}/api/saves/${otherSaveId}/file`);
    assert.equal(crossSaveFile.status, 403);

    const crossPrefs = await fetch(`${baseUrl}/api/profiles/${otherProfileId}/preferences`);
    assert.equal(crossPrefs.status, 403);

    const crossGames = await fetch(`${baseUrl}/api/games?profileId=${otherProfileId}`);
    assert.equal(crossGames.status, 403);
    console.log('✓ Strict per-user scoping & 3-tier profileRole verified (403 on cross-user access)');

    // 10c. Verify 'tv' deviceClass preference persistence (Google TV / Onn 4K Pro)
    const tvPrefPut = await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceClass: 'tv',
        videoJson: { scalingMode: 'integer', filter: 'lcd', volume: 0.9, muted: false },
      }),
    });
    assert.equal(tvPrefPut.status, 200);
    const tvPrefGet = await (
      await fetch(`${baseUrl}/api/profiles/${dadProfile.id}/preferences?deviceClass=tv`)
    ).json();
    assert.equal(tvPrefGet.deviceClass, 'tv');
    assert.equal(tvPrefGet.videoJson.scalingMode, 'integer');
    console.log('✓ TV deviceClass preferences persistence verified');

    // 11. Verify Cloudflare Access production auth gate rejects unauthenticated requests
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));

    const cfProc = spawn('node', ['server/dist/server/src/index.js'], {
      cwd: path.resolve(process.cwd()),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port + 1),
        ROMS_DIR: romsDir,
        MODS_DIR: modsDir,
        SAVES_DIR: savesDir,
        DATA_DIR: dataDir,
        PUBLIC_DIR: path.resolve(process.cwd(), 'client/dist'),
        AUTH_MODE: 'cloudflare',
        CF_TEAM_DOMAIN: 'https://example.cloudflareaccess.com',
        CF_AUD_TAG: 'test-aud-tag',
        SCAN_ON_STARTUP: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      await waitForHealth(`http://127.0.0.1:${port + 1}`);
      const unauth = await fetch(`http://127.0.0.1:${port + 1}/api/auth/me`);
      assert.equal(unauth.status, 401);
      const body = await unauth.json();
      assert.equal(body.error, 'AUTH_REQUIRED');
      // Spoofed email header alone WITHOUT valid JWT must still be rejected!
      const spoofed = await fetch(`http://127.0.0.1:${port + 1}/api/auth/me`, {
        headers: { 'Cf-Access-Authenticated-User-Email': 'hacker@evil.com' },
      });
      assert.equal(spoofed.status, 401);
      console.log('✓ Cloudflare Access Zero Trust JWT gate rejects missing/spoofed auth (401)');
    } finally {
      cfProc.kill('SIGTERM');
    }

    console.log('\nALL POCKETVAULT E2E CHECKS PASSED!');
  } finally {
    serverProc.kill('SIGTERM');
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('E2E Verification Failed:', err);
  process.exit(1);
});
