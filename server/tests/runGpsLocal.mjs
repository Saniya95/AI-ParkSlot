import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { spawn } from 'child_process';
import http from 'http';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, '..');

const TEST_PORT = parseInt(process.env.GPS_TEST_PORT || '5001', 10);
const TEST_BASE_URL = process.env.GPS_TEST_BASE_URL || `http://localhost:${TEST_PORT}/api`;
const TEST_DB_NAME = 'aiparkslot_test';

/**
 * Check if the target port is available before starting
 */
function isPortAvailable(port) {
  return new Promise((resolve) => {
    const tester = net.createServer()
      .once('error', () => {
        resolve(false);
      })
      .once('listening', () => {
        tester.once('close', () => resolve(true)).close();
      })
      .listen(port, '127.0.0.1');
  });
}

/**
 * Poll the test server's health endpoint until it is online and connected
 */
function checkServerHealth(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, (res) => {
      if (res.statusCode !== 200) return resolve(false);
      let rawData = '';
      res.on('data', (chunk) => { rawData += chunk; });
      res.on('end', () => {
        try {
          const body = JSON.parse(rawData);
          resolve(body.mongoConnected === true || body.status === 'ONLINE');
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1200, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  console.log('================================================================');
  console.log('🤖 AI ParkSlot — Local GPS Gate Automated Test Orchestrator');
  console.log('================================================================\n');

  // 1. Safety check: ensure target port 5001 is available
  const portAvailable = await isPortAvailable(TEST_PORT);
  if (!portAvailable) {
    console.error(`❌ [ORCHESTRATOR ERROR] Port ${TEST_PORT} is already occupied.`);
    console.error(`❌ Please terminate the process listening on port ${TEST_PORT} or set a custom GPS_TEST_PORT.`);
    process.exit(1);
  }

  let replSet = null;
  let serverProcess = null;
  let testExitCode = 1;
  let isCleaningUp = false;

  const teardown = async () => {
    if (isCleaningUp) return;
    isCleaningUp = true;
    console.log('\n🧹 [TEARDOWN] Stopping isolated test server and memory replica set...');

    // Terminate server process
    if (serverProcess && serverProcess.exitCode === null) {
      try {
        serverProcess.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 600));
        if (serverProcess.exitCode === null) {
          serverProcess.kill('SIGKILL');
        }
      } catch (err) {
        console.warn('⚠️ Warning killing test server process:', err.message);
      }
    }

    // Stop MongoMemoryReplSet
    if (replSet) {
      try {
        await replSet.stop({ doCleanup: true, force: true });
        console.log('✅ In-memory replica set stopped cleanly.');
      } catch (err) {
        console.warn('⚠️ Warning stopping MongoMemoryReplSet:', err.message);
      }
    }
  };

  // Signal handlers for graceful cleanup on Ctrl+C (SIGINT / SIGTERM)
  process.on('SIGINT', async () => {
    console.log('\n🛑 Interrupted by user (SIGINT). Initiating graceful teardown...');
    await teardown();
    process.exit(130);
  });

  process.on('SIGTERM', async () => {
    console.log('\n🛑 Terminated (SIGTERM). Initiating graceful teardown...');
    await teardown();
    process.exit(143);
  });

  try {
    // 2. Start MongoMemoryReplSet with WiredTiger for replica set multi-document transactions
    console.log('🚀 [Step 1/4] Starting temporary MongoMemoryReplSet (WiredTiger)...');
    replSet = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
        storageEngine: 'wiredTiger'
      }
    });

    const testMongoUri = replSet.getUri(TEST_DB_NAME);
    console.log(`✅ Temporary MongoMemoryReplSet active with WiredTiger transaction engine.`);
    console.log(`🔒 Target isolated test database: "${TEST_DB_NAME}"`);

    // 3. Child environment configuration
    // Crucial: child env overrides any .env values, and MONGO_URI is scrubbed
    const childEnv = {
      ...process.env,
      GPS_GATE_TEST_MODE: 'true',
      TEST_MONGO_URI: testMongoUri,
      GPS_TEST_PORT: String(TEST_PORT),
      GPS_TEST_BASE_URL: TEST_BASE_URL,
      MONGO_URI: '', // Strictly neutralizes application production MONGO_URI
      USE_IN_MEMORY_DB: 'false'
    };

    // 4. Spawn isolated test server on port 5001
    console.log(`\n🚀 [Step 2/4] Spawning isolated test server on port ${TEST_PORT}...`);
    serverProcess = spawn(process.execPath, [path.join(SERVER_DIR, 'server.js')], {
      cwd: SERVER_DIR,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    serverProcess.stdout.on('data', (data) => {
      const line = data.toString();
      if (line.includes('[GPS_TEST_MODE]')) {
        process.stdout.write(line);
      }
    });

    serverProcess.stderr.on('data', (data) => {
      process.stderr.write(`[test-server:err] ${data.toString()}`);
    });

    serverProcess.on('error', (err) => {
      console.error('❌ Failed to spawn test server:', err);
    });

    // 5. Wait for test server to become online and healthy
    console.log(`⏳ [Step 3/4] Waiting for test server to listen and connect at ${TEST_BASE_URL}/health...`);
    const waitStartTime = Date.now();
    const TIMEOUT_MS = 30000;
    let isServerReady = false;

    while (Date.now() - waitStartTime < TIMEOUT_MS) {
      if (serverProcess.exitCode !== null) {
        throw new Error(`Test server exited prematurely with code ${serverProcess.exitCode}`);
      }

      if (await checkServerHealth(TEST_BASE_URL)) {
        isServerReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 400));
    }

    if (!isServerReady) {
      throw new Error(`Timed out waiting for test server on port ${TEST_PORT} to become ready.`);
    }

    console.log(`✅ Test server is active, listening on port ${TEST_PORT}, and connected to database "${TEST_DB_NAME}".`);

    // 6. Spawn tests/gpsGateTests.js
    console.log(`\n🚀 [Step 4/4] Spawning GPS Smart Gate test suite (27 tests across 9 test groups)...\n`);
    const testRunner = spawn(process.execPath, [path.join(SERVER_DIR, 'tests', 'gpsGateTests.js')], {
      cwd: SERVER_DIR,
      env: childEnv,
      stdio: 'inherit'
    });

    testExitCode = await new Promise((resolve) => {
      testRunner.on('exit', (code, signal) => {
        if (signal) {
          resolve(1);
        } else {
          resolve(code ?? 0);
        }
      });
    });

    console.log(`\n================================================================`);
    console.log(`🏁 GPS Test Suite Finished With Exit Code: ${testExitCode}`);
    console.log(`================================================================`);
  } catch (err) {
    console.error('\n❌ [ORCHESTRATOR ERROR]:', err.message);
    testExitCode = 1;
  } finally {
    await teardown();
    process.exitCode = testExitCode;
  }
}

main();
