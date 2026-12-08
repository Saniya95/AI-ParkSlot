import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { spawn } from 'child_process';
import http from 'http';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, '..');
const PORT = 5000;
const HEALTH_URL = `http://localhost:${PORT}/api/health`;

/**
 * Check if port 5000 is available before starting
 */
function isPortAvailable(port) {
  return new Promise((resolve) => {
    const tester = net.createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        tester.once('close', () => resolve(true)).close();
      })
      .listen(port, '127.0.0.1');
  });
}

/**
 * Poll the backend health endpoint until it is fully ONLINE with database 'aiparkingslot'
 */
function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(HEALTH_URL, (res) => {
      if (res.statusCode !== 200) return resolve(false);
      let rawData = '';
      res.on('data', (chunk) => { rawData += chunk; });
      res.on('end', () => {
        try {
          const body = JSON.parse(rawData);
          const isOnline = body.status === 'ONLINE';
          const isMongoConnected = body.mongoConnected === true;
          const isCorrectDb = body.database === 'aiparkingslot';
          resolve(isOnline && isMongoConnected && isCorrectDb);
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
  console.log('🚗 AI ParkSlot — Local In-Memory Browser Demo Runner');
  console.log('================================================================\n');

  // 1. Port safety check: abort if port 5000 is occupied
  const portFree = await isPortAvailable(PORT);
  if (!portFree) {
    console.error(`❌ [PORT_CONFLICT] Port ${PORT} is already in use by another running process.`);
    console.error(`❌ Please stop any existing server running on port ${PORT} before starting the local demo.`);
    console.error(`❌ Aborting safely without touching existing processes.`);
    process.exit(1);
  }

  let replSet = null;
  let serverProcess = null;
  let isTearingDown = false;

  const teardown = async () => {
    if (isTearingDown) return;
    isTearingDown = true;
    console.log('\n🧹 [TEARDOWN] Stopping backend server and in-memory replica set...');

    if (serverProcess && serverProcess.exitCode === null) {
      try {
        serverProcess.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 600));
        if (serverProcess.exitCode === null) {
          serverProcess.kill('SIGKILL');
        }
      } catch (err) {
        console.warn('⚠️ Warning killing server process:', err.message);
      }
    }

    if (replSet) {
      try {
        await replSet.stop({ doCleanup: true, force: true });
        console.log('✅ Temporary in-memory replica set stopped.');
      } catch (err) {
        console.warn('⚠️ Warning stopping MongoMemoryReplSet:', err.message);
      }
    }
  };

  process.on('SIGINT', async () => {
    console.log('\n🛑 Interrupted by user (Ctrl+C). Shutting down demo environment...');
    await teardown();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    console.log('\n🛑 Termination signal received. Shutting down demo environment...');
    await teardown();
    process.exit(0);
  });

  try {
    // 2. Start MongoMemoryReplSet with WiredTiger
    console.log('🚀 [1/3] Starting ephemeral MongoMemoryReplSet (WiredTiger)...');
    replSet = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
        storageEngine: 'wiredTiger'
      }
    });

    const localReplUri = replSet.getUri('aiparkingslot');

    // 3. Strict safety validation: verify local URI
    const isLocalhost = localReplUri.includes('127.0.0.1') || localReplUri.includes('localhost');
    const isRemote = localReplUri.includes('mongodb.net') || localReplUri.startsWith('mongodb+srv://');

    if (!isLocalhost || isRemote) {
      console.error('❌ [SAFETY_VIOLATION] Generated replica set URI does not resolve strictly to localhost/127.0.0.1.');
      console.error('❌ Refusing startup to protect external/Atlas databases.');
      await teardown();
      process.exit(1);
    }

    console.log('✅ Temporary WiredTiger replica set active on loopback interface (127.0.0.1).');
    console.log('🔒 Isolated database: "aiparkingslot" (in-memory, multi-document transaction ready).');

    // 4. Child environment overrides: isolate from production Atlas and test configurations
    const childEnv = {
      ...process.env,
      MONGO_URI: localReplUri,
      GPS_GATE_TEST_MODE: 'false',
      USE_IN_MEMORY_DB: 'false',
      TEST_MONGO_URI: '',
      PORT: String(PORT),
      DEMO_GPS_SIMULATOR_ENABLED: 'true',
      // CONTROLLED POSITIVE GPS TEST CONFIGURATION:
      // Enables test coordinates for District Super-Specialty Hospital main entrance
      // to permit positive geofence validation during local in-memory browser demo.
      DEMO_HOSPITAL_TEST_GPS: process.env.DEMO_HOSPITAL_TEST_GPS || 'true',
      TEST_GPS_LAT: process.env.TEST_GPS_LAT || '23.524900278301548',
      TEST_GPS_LNG: process.env.TEST_GPS_LNG || '77.80306221110085'
    };

    // 5. Spawn existing server.js
    console.log(`\n🚀 [2/3] Spawning backend server on port ${PORT}...`);
    serverProcess = spawn(process.execPath, [path.join(SERVER_DIR, 'server.js')], {
      cwd: SERVER_DIR,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    serverProcess.stdout.on('data', (d) => {
      process.stdout.write(`[backend] ${d.toString()}`);
    });

    serverProcess.stderr.on('data', (d) => {
      process.stderr.write(`[backend:err] ${d.toString()}`);
    });

    serverProcess.on('error', (err) => {
      console.error('❌ Failed to spawn backend process:', err);
    });

    // 6. Wait for /api/health to confirm ONLINE, mongoConnected=true, database=aiparkingslot
    console.log(`⏳ [3/3] Waiting for backend to initialize and seed database...`);
    const startTime = Date.now();
    const TIMEOUT_MS = 35000;
    let isHealthy = false;

    while (Date.now() - startTime < TIMEOUT_MS) {
      if (serverProcess.exitCode !== null) {
        throw new Error(`Backend server exited prematurely with code ${serverProcess.exitCode}`);
      }

      if (await checkHealth()) {
        isHealthy = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!isHealthy) {
      throw new Error(`Timed out waiting for backend on port ${PORT} to report healthy and seeded.`);
    }

    console.log('\n================================================================');
    console.log('🎉 LOCAL DEMO BACKEND READY & ACTIVE!');
    console.log('================================================================');
    console.log('🌐 Frontend UI URL:     http://localhost:3000');
    console.log('📡 Backend API URL:     http://localhost:5000/api');
    console.log('🏥 Health Check:        http://localhost:5000/api/health');
    console.log('----------------------------------------------------------------');
    console.log('🔑 DEMO LOGIN CREDENTIALS (Pre-Seeded):');
    console.log('   👤 Customer Account:');
    console.log('      Email:    user@aiparkslot.com');
    console.log('      Password: user123');
    console.log('   🛡️ Administrator Account:');
    console.log('      Email:    aiparkingslotadmin@gmail.com');
    console.log('      Password: aiparkingslotadmin123');
    console.log('----------------------------------------------------------------');
    console.log('💡 Press Ctrl+C at any time to gracefully stop the demo backend.');
    console.log('================================================================\n');

    // Keep the runner alive until child exits or Ctrl+C
    await new Promise((resolve) => {
      serverProcess.on('exit', (code) => {
        console.log(`ℹ️ Backend server process exited with code ${code}.`);
        resolve();
      });
    });
  } catch (err) {
    console.error('\n❌ [DEMO_ERROR]:', err.message);
  } finally {
    await teardown();
  }
}

main();
