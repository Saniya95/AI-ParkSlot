import React, { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { 
  ShieldCheck, 
  LogIn, 
  LogOut, 
  Scan, 
  Camera, 
  CheckCircle, 
  AlertTriangle, 
  Sparkles, 
  Clock, 
  Car,
  CreditCard,
  Layers,
  ArrowRight,
  QrCode,
  MapPin,
  Radio,
  Key,
  RefreshCw,
  Unlock,
  Lock,
  Copy
} from 'lucide-react';

export default function GateKiosk({ venues, bookings, onRefresh, authToken }) {
  const [activeKioskMode, setActiveKioskMode] = useState('entry'); // 'entry' | 'exit' | 'alpr'
  
  // Entry terminal states
  const [entryCode, setEntryCode] = useState('');
  const [entryResult, setEntryResult] = useState(null);
  const [entryLoading, setEntryLoading] = useState(false);

  // Exit terminal states
  const [exitCode, setExitCode] = useState('');
  const [exitResult, setExitResult] = useState(null);
  const [exitLoading, setExitLoading] = useState(false);

  // ALPR states
  const [plateInput, setPlateInput] = useState('MP 04 ZB 8899');
  const [selectedVenueId, setSelectedVenueId] = useState(venues[0]?._id || '');
  const [alprResult, setAlprResult] = useState(null);
  const [alprLoading, setAlprLoading] = useState(false);

  // Active parked bookings for quick test selection
  const activeBookings = bookings.filter(b => b.status === 'active');
  const upcomingBookings = bookings.filter(b => b.status === 'booked');

  // GPS Smart Gate Kiosk states (Session kept in React state memory, never in localStorage!)
  const [gateIdInput, setGateIdInput] = useState('');
  const [gateSecretInput, setGateSecretInput] = useState('');
  const [gateAuthToken, setGateAuthToken] = useState('');
  const [gateInfo, setGateInfo] = useState(null);
  const [gateAuthLoading, setGateAuthLoading] = useState(false);
  const [gateAuthError, setGateAuthError] = useState('');
  const [currentChallenge, setCurrentChallenge] = useState(null);
  const [challengeSecondsLeft, setChallengeSecondsLeft] = useState(90);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [kioskAuthResult, setKioskAuthResult] = useState(null);
  const [registeredGates, setRegisteredGates] = useState([]);
  const [copiedNonce, setCopiedNonce] = useState(false);

  // Load registered gates for quick selection if admin token is present
  useEffect(() => {
    if (authToken) {
      fetch('/api/admin/gates', {
        headers: { 'Authorization': `Bearer ${authToken}` }
      })
        .then(res => res.json())
        .then(data => {
          if (data.success && data.gates) {
            setRegisteredGates(data.gates);
            if (!gateIdInput && data.gates.length > 0) {
              setGateIdInput(data.gates[0].gateId);
            }
          }
        })
        .catch(() => {});
    }
  }, [authToken]);

  // Request fresh challenge
  const fetchNewChallenge = async (tokenOverride) => {
    const token = tokenOverride || gateAuthToken;
    if (!token) return;

    setChallengeLoading(true);
    try {
      const res = await fetch('/api/gate/challenge', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (data.success && data.challenge) {
        setCurrentChallenge(data.challenge);
        setChallengeSecondsLeft(data.challenge.expiresInSeconds || 90);
      } else {
        setGateAuthError(data.message || 'Failed to generate dynamic challenge.');
      }
    } catch (err) {
      setGateAuthError('Challenge connection failed: ' + err.message);
    } finally {
      setChallengeLoading(false);
    }
  };

  // Authenticate Gate Terminal
  const handleGateLogin = async (e) => {
    if (e) e.preventDefault();
    if (!gateIdInput.trim() || !gateSecretInput.trim()) {
      setGateAuthError('Please enter both Gate ID and Gate Secret.');
      return;
    }

    setGateAuthLoading(true);
    setGateAuthError('');
    setKioskAuthResult(null);

    try {
      const res = await fetch('/api/gate/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gateId: gateIdInput.trim(),
          secret: gateSecretInput.trim()
        })
      });

      const data = await res.json();
      if (data.success && data.token) {
        setGateAuthToken(data.token);
        setGateInfo(data.gate);
        setGateAuthError('');
        await fetchNewChallenge(data.token);
      } else {
        setGateAuthError(data.message || 'Gate authentication failed.');
      }
    } catch (err) {
      setGateAuthError('Authentication network error: ' + err.message);
    } finally {
      setGateAuthLoading(false);
    }
  };

  // Disconnect / Log Out Gate
  const handleGateLogout = () => {
    setGateAuthToken('');
    setGateInfo(null);
    setCurrentChallenge(null);
    setKioskAuthResult(null);
    setGateSecretInput('');
  };

  // Countdown timer effect
  useEffect(() => {
    if (!gateAuthToken || !currentChallenge || kioskAuthResult) return;

    const interval = setInterval(() => {
      setChallengeSecondsLeft((prev) => {
        if (prev <= 1) {
          fetchNewChallenge();
          return 90;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [gateAuthToken, currentChallenge, kioskAuthResult]);

  // Polling challenge status effect to detect customer scan
  useEffect(() => {
    if (!gateAuthToken || !currentChallenge || kioskAuthResult) return;

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`/api/gate/challenge/${currentChallenge.id}/status`, {
          headers: { 'Authorization': `Bearer ${gateAuthToken}` }
        });
        const data = await res.json();

        if (data.success && data.isConsumed) {
          setKioskAuthResult({
            success: true,
            message: `BOOM BARRIER OPENED: Welcome ${data.booking?.userName || 'Driver'} (${data.booking?.vehicleNumber} • Slot ${data.booking?.slotNumber})`,
            booking: data.booking
          });
          if (onRefresh) onRefresh();

          setTimeout(() => {
            setKioskAuthResult(null);
            fetchNewChallenge();
          }, 5000);
        }
      } catch (err) {
        // Quiet poll error
      }
    }, 2000);

    return () => clearInterval(pollInterval);
  }, [gateAuthToken, currentChallenge, kioskAuthResult]);

  // Handle Entry QR Scan
  const handleEntryScan = async (codeToUse) => {
    const code = codeToUse || entryCode;
    if (!code.trim()) return;

    setEntryLoading(true);
    setEntryResult(null);

    try {
      const res = await fetch('/api/scan/entry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ bookingCode: code.trim(), operator: 'Kiosk Barrier Scanner A' })
      });

      const data = await res.json();
      setEntryResult(data);
      if (data.success && onRefresh) onRefresh();
    } catch (err) {
      setEntryResult({ success: false, message: err.message });
    } finally {
      setEntryLoading(false);
    }
  };

  // Handle Exit QR Scan
  const handleExitScan = async (codeToUse) => {
    const code = codeToUse || exitCode;
    if (!code.trim()) return;

    setExitLoading(true);
    setExitResult(null);

    try {
      const res = await fetch('/api/scan/exit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ bookingCode: code.trim(), operator: 'Exit Gate Barrier B' })
      });

      const data = await res.json();
      setExitResult(data);
      if (data.success && onRefresh) onRefresh();
    } catch (err) {
      setExitResult({ success: false, message: err.message });
    } finally {
      setExitLoading(false);
    }
  };

  // Handle ALPR Plate Recognition
  const handleVerifyPlate = async () => {
    if (!plateInput.trim() || !selectedVenueId) return;

    setAlprLoading(true);
    setAlprResult(null);

    try {
      const res = await fetch('/api/ai/verify-plate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ plateNumber: plateInput.trim(), venueId: selectedVenueId })
      });

      const data = await res.json();
      setAlprResult(data);
    } catch (err) {
      setAlprResult({ verified: false, message: err.message });
    } finally {
      setAlprLoading(false);
    }
  };

  return (
    <div>
      {/* Header */}
      <div style={{ marginBottom: '1.5rem' }}>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          Gate Barrier Kiosk & Dual QR Scanner
        </h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-dim)', margin: 0 }}>
          Dedicated entry and exit barrier terminals with real-time slot state management & computer vision verification.
        </p>
      </div>

      {/* Mode Switcher Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem' }}>
        <button
          onClick={() => setActiveKioskMode('entry')}
          className="btn btn-secondary"
          style={{
            borderColor: activeKioskMode === 'entry' ? 'var(--color-vacant)' : 'var(--border-subtle)',
            background: activeKioskMode === 'entry' ? 'rgba(16, 185, 129, 0.12)' : 'var(--bg-secondary)',
            color: activeKioskMode === 'entry' ? 'var(--color-vacant)' : 'var(--text-muted)'
          }}
        >
          <LogIn size={16} />
          <span>Entry Terminal (Scan Entry QR)</span>
        </button>

        <button
          onClick={() => setActiveKioskMode('exit')}
          className="btn btn-secondary"
          style={{
            borderColor: activeKioskMode === 'exit' ? 'var(--color-occupied)' : 'var(--border-subtle)',
            background: activeKioskMode === 'exit' ? 'rgba(239, 68, 68, 0.12)' : 'var(--bg-secondary)',
            color: activeKioskMode === 'exit' ? 'var(--color-occupied)' : 'var(--text-muted)'
          }}
        >
          <LogOut size={16} />
          <span>Exit Terminal (Scan Exit QR)</span>
        </button>

        <button
          onClick={() => setActiveKioskMode('alpr')}
          className="btn btn-secondary"
          style={{
            borderColor: activeKioskMode === 'alpr' ? 'var(--accent-ai)' : 'var(--border-subtle)',
            background: activeKioskMode === 'alpr' ? 'rgba(14, 165, 233, 0.12)' : 'var(--bg-secondary)',
            color: activeKioskMode === 'alpr' ? 'var(--accent-ai)' : 'var(--text-muted)'
          }}
        >
          <Camera size={16} />
          <span>ALPR Computer Vision Plate Match</span>
        </button>

        <button
          onClick={() => setActiveKioskMode('gps')}
          className="btn btn-secondary"
          style={{
            borderColor: activeKioskMode === 'gps' ? 'var(--accent-ai)' : 'var(--border-subtle)',
            background: activeKioskMode === 'gps' ? 'rgba(14, 165, 233, 0.15)' : 'var(--bg-secondary)',
            color: activeKioskMode === 'gps' ? 'var(--accent-ai)' : 'var(--text-muted)'
          }}
        >
          <QrCode size={16} />
          <span>GPS Smart Gate (Dynamic QR)</span>
        </button>
      </div>

      {/* 1. ENTRY TERMINAL */}
      {activeKioskMode === 'entry' && (
        <div className="card" style={{ border: '1px solid rgba(16, 185, 129, 0.4)', background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.04), var(--bg-card))' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
            <div style={{ background: 'rgba(16, 185, 129, 0.2)', padding: '0.5rem', borderRadius: '8px' }}>
              <LogIn size={20} color="var(--color-vacant)" />
            </div>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Gate 1 • Entry Kiosk
              </h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                Scanned on entering. Validates reservation, unlocks boom barrier, and marks slot as Occupied.
              </p>
            </div>
          </div>

          {/* Quick Select Upcoming Booking for Testing */}
          {upcomingBookings.length > 0 && (
            <div style={{ marginBottom: '1.25rem', background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                ⚡ One-Click Test: Pick an upcoming driver arriving right now:
              </span>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {upcomingBookings.slice(0, 4).map(b => (
                  <button
                    key={b._id}
                    onClick={() => {
                      setEntryCode(b.bookingCode);
                      handleEntryScan(b.bookingCode);
                    }}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem' }}
                  >
                    <span>{b.userName} ({b.vehicleNumber} • Slot {b.slotNumber})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <input
              type="text"
              placeholder="Scan Entry QR or enter Booking Code (e.g. APS-384912)"
              value={entryCode}
              onChange={(e) => setEntryCode(e.target.value)}
              style={{ fontFamily: 'monospace', fontSize: '0.95rem' }}
            />
            <button
              onClick={() => handleEntryScan()}
              disabled={entryLoading}
              className="btn btn-success"
              style={{ padding: '0 1.5rem', whiteSpace: 'nowrap' }}
            >
              <Scan size={16} />
              <span>{entryLoading ? 'Scanning...' : 'Verify Entry'}</span>
            </button>
          </div>

          {/* Entry Scan Result View */}
          {entryResult && (
            <div style={{
              background: entryResult.success ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
              border: `1px solid ${entryResult.success ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
              borderRadius: 'var(--radius-md)',
              padding: '1.25rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                {entryResult.success ? <CheckCircle size={20} color="var(--color-vacant)" /> : <AlertTriangle size={20} color="var(--color-occupied)" />}
                <strong style={{ color: entryResult.success ? 'var(--color-vacant)' : 'var(--color-occupied)', fontSize: '1rem' }}>
                  {entryResult.message}
                </strong>
              </div>

              {entryResult.booking && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', marginTop: '0.75rem', fontSize: '0.85rem' }}>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Assigned Slot</span>
                    <strong style={{ color: 'var(--text-main)', fontSize: '1.1rem' }}>{entryResult.booking.slotNumber}</strong>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Vehicle Plate</span>
                    <strong style={{ color: 'var(--accent-ai)', fontFamily: 'monospace' }}>{entryResult.booking.vehicleNumber}</strong>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Barrier Status</span>
                    <strong style={{ color: 'var(--color-vacant)' }}>🟢 Barrier OPEN</strong>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Slot Status Updated</span>
                    <span className="badge badge-occupied">Marked as Occupied</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 2. EXIT TERMINAL */}
      {activeKioskMode === 'exit' && (
        <div className="card" style={{ border: '1px solid rgba(239, 68, 68, 0.4)', background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.04), var(--bg-card))' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
            <div style={{ background: 'rgba(239, 68, 68, 0.2)', padding: '0.5rem', borderRadius: '8px' }}>
              <LogOut size={20} color="var(--color-occupied)" />
            </div>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Gate 2 • Exit Kiosk
              </h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                Scanned on exiting. Calculates parked duration & settles bill.
                <strong style={{ color: 'var(--accent-ai)', display: 'block' }}>
                  Rule: Slot is marked as VACANT only if there is no upcoming booking on that place!
                </strong>
              </p>
            </div>
          </div>

          {/* Quick Select Currently Parked Vehicles */}
          {activeBookings.length > 0 && (
            <div style={{ marginBottom: '1.25rem', background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                🚗 One-Click Test: Pick an active parked vehicle to exit:
              </span>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {activeBookings.map(b => (
                  <button
                    key={b._id}
                    onClick={() => {
                      setExitCode(b.bookingCode);
                      handleExitScan(b.bookingCode);
                    }}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                  >
                    <span>{b.userName} ({b.vehicleNumber} • Slot {b.slotNumber})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <input
              type="text"
              placeholder="Scan Exit QR or enter Booking Code (e.g. APS-712891)"
              value={exitCode}
              onChange={(e) => setExitCode(e.target.value)}
              style={{ fontFamily: 'monospace', fontSize: '0.95rem' }}
            />
            <button
              onClick={() => handleExitScan()}
              disabled={exitLoading}
              className="btn btn-danger"
              style={{ padding: '0 1.5rem', whiteSpace: 'nowrap' }}
            >
              <Scan size={16} />
              <span>{exitLoading ? 'Calculating...' : 'Verify Exit'}</span>
            </button>
          </div>

          {/* Exit Scan Result View */}
          {exitResult && (
            <div style={{
              background: exitResult.success ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
              border: `1px solid ${exitResult.success ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
              borderRadius: 'var(--radius-md)',
              padding: '1.25rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                {exitResult.success ? <CheckCircle size={20} color="var(--color-vacant)" /> : <AlertTriangle size={20} color="var(--color-occupied)" />}
                <strong style={{ color: exitResult.success ? 'var(--color-vacant)' : 'var(--color-occupied)', fontSize: '1rem' }}>
                  {exitResult.message}
                </strong>
              </div>

              {exitResult.booking && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', marginTop: '0.75rem', fontSize: '0.85rem' }}>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Parked Duration</span>
                    <strong style={{ color: 'var(--text-main)' }}>{exitResult.booking.actualHours} Hours</strong>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Final Payment</span>
                    <strong style={{ color: 'var(--color-vacant)' }}>₹{exitResult.booking.finalAmount} (Settled)</strong>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Slot Status Transition</span>
                    <span className={`badge ${exitResult.slotStatusAfterExit === 'vacant' ? 'badge-vacant' : 'badge-reserved'}`}>
                      {exitResult.slotStatusAfterExit.toUpperCase()}
                    </span>
                  </div>
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px' }}>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem', display: 'block' }}>Upcoming Booking Check</span>
                    <strong style={{ color: exitResult.upcomingBookingSummary ? 'var(--color-reserved)' : 'var(--color-vacant)', fontSize: '0.8rem' }}>
                      {exitResult.upcomingBookingSummary 
                        ? `Yes: ${exitResult.upcomingBookingSummary.bookingCode}` 
                        : 'None: Area marked Vacant'}
                    </strong>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. ALPR COMPUTER VISION TERMINAL */}
      {activeKioskMode === 'alpr' && (
        <div className="card" style={{ border: '1px solid rgba(14, 165, 233, 0.4)', background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.04), var(--bg-card))' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
            <div style={{ background: 'rgba(14, 165, 233, 0.2)', padding: '0.5rem', borderRadius: '8px' }}>
              <Camera size={20} color="var(--accent-ai)" />
            </div>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Automatic License Plate Recognition (ALPR/OCR)
              </h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                Computer vision camera captures vehicle license plate and checks database for active or upcoming reservations.
              </p>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                Detected Vehicle Plate Number:
              </label>
              <input
                type="text"
                value={plateInput}
                onChange={(e) => setPlateInput(e.target.value.toUpperCase())}
                placeholder="e.g. MP 04 ZB 8899"
                style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '1.05rem', letterSpacing: '0.05em' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                Gate Camera Location:
              </label>
              <select value={selectedVenueId} onChange={(e) => setSelectedVenueId(e.target.value)}>
                {venues.map(v => (
                  <option key={v._id} value={v._id}>{v.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem' }}>
            {['MP 04 ZB 8899', 'MP 04 CB 4521', 'MP 04 CD 3344', 'MH 12 AB 9988'].map(p => (
              <button
                key={p}
                onClick={() => setPlateInput(p)}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '0.75rem', fontFamily: 'monospace' }}
              >
                {p}
              </button>
            ))}
          </div>

          <button
            onClick={handleVerifyPlate}
            disabled={alprLoading}
            className="btn btn-primary"
            style={{ width: '100%', padding: '0.75rem' }}
          >
            <Sparkles size={16} />
            <span>{alprLoading ? 'Processing Computer Vision OCR...' : 'Run ALPR Gate Match'}</span>
          </button>

          {/* ALPR Result */}
          {alprResult && (
            <div style={{
              marginTop: '1.25rem',
              background: alprResult.verified ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
              border: `1px solid ${alprResult.verified ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
              borderRadius: 'var(--radius-md)',
              padding: '1.25rem'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <span style={{ fontWeight: 700, color: alprResult.verified ? 'var(--color-vacant)' : 'var(--color-occupied)' }}>
                  {alprResult.verified ? 'Plate Verified • Booking Active' : 'Unregistered Vehicle'}
                </span>
                <span className="badge badge-ai">
                  Confidence: {alprResult.matchConfidence}%
                </span>
              </div>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-main)', margin: 0 }}>
                {alprResult.message}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 4. GPS SMART GATE DYNAMIC QR TERMINAL */}
      {activeKioskMode === 'gps' && (
        <div>
          {!gateAuthToken ? (
            <div className="card" style={{ border: '1px solid rgba(14, 165, 233, 0.4)', background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.04), var(--bg-card))' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1.25rem' }}>
                <div style={{ background: 'rgba(14, 165, 233, 0.2)', padding: '0.5rem', borderRadius: '8px' }}>
                  <Radio size={20} color="var(--accent-ai)" />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                    GPS Smart Gate Kiosk Terminal
                  </h3>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                    Authenticate this physical barrier terminal with its Gate ID and secret to broadcast dynamic single-use GPS challenges.
                  </p>
                </div>
              </div>

              {registeredGates.length > 0 && (
                <div style={{ marginBottom: '1.25rem', background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                    ⚡ Registered Gates on Facility:
                  </span>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {registeredGates.map(g => (
                      <button
                        key={g.gateId}
                        type="button"
                        onClick={() => {
                          setGateIdInput(g.gateId);
                        }}
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem' }}
                      >
                        <span style={{ fontWeight: 700 }}>{g.gateId}</span> ({g.name} • {g.type.toUpperCase()})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleGateLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                    Gate Terminal Identifier (Gate ID)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. GATE-TEST-ENTRY or GATE-A1"
                    value={gateIdInput}
                    onChange={(e) => setGateIdInput(e.target.value.toUpperCase())}
                    style={{ fontFamily: 'monospace', fontSize: '0.95rem', width: '100%' }}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                    Gate Security Secret Key
                  </label>
                  <input
                    type="password"
                    placeholder="Enter gate secret issued during gate registration"
                    value={gateSecretInput}
                    onChange={(e) => setGateSecretInput(e.target.value)}
                    style={{ fontSize: '0.95rem', width: '100%' }}
                    required
                  />
                </div>

                {gateAuthError && (
                  <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <AlertTriangle size={16} />
                    <span>{gateAuthError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={gateAuthLoading}
                  className="btn btn-primary"
                  style={{ padding: '0.75rem', marginTop: '0.5rem' }}
                >
                  <Key size={16} />
                  <span>{gateAuthLoading ? 'Authenticating Gate...' : 'Connect & Open Kiosk Session'}</span>
                </button>
              </form>
            </div>
          ) : (
            <div className="card" style={{ border: '1px solid rgba(14, 165, 233, 0.4)', background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.05), var(--bg-card))' }}>
              {/* Gate Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '1rem', marginBottom: '1.25rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.35rem' }}>
                    <span style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)' }}>
                      {gateInfo?.name || 'Gate Barrier Terminal'}
                    </span>
                    <span className={`badge ${gateInfo?.type === 'entry' ? 'badge-vacant' : 'badge-occupied'}`}>
                      {gateInfo?.type === 'entry' ? '🟢 ENTRY BARRIER' : '🔴 EXIT BARRIER'}
                    </span>
                    <span className="badge badge-ai" style={{ fontFamily: 'monospace' }}>
                      {gateInfo?.gateId}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '0.8rem', color: 'var(--text-dim)', flexWrap: 'wrap' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <MapPin size={14} color="var(--accent-ai)" />
                      {gateInfo?.latitude?.toFixed(4)}, {gateInfo?.longitude?.toFixed(4)}
                    </span>
                    <span>• Allowed Radius: <strong>{gateInfo?.radiusMeters || 100}m</strong></span>
                    <span>• Status: <strong style={{ color: 'var(--color-vacant)' }}>ONLINE & BROADCASTING</strong></span>
                  </div>
                </div>

                <button
                  onClick={handleGateLogout}
                  className="btn btn-secondary btn-sm"
                  style={{ borderColor: 'rgba(239, 68, 68, 0.3)', color: '#ef4444' }}
                >
                  <Lock size={14} />
                  <span>Disconnect Gate</span>
                </button>
              </div>

              {/* Barrier Open Notification Banner */}
              {kioskAuthResult && (
                <div style={{
                  background: 'rgba(16, 185, 129, 0.15)',
                  border: '2px solid rgba(16, 185, 129, 0.6)',
                  borderRadius: 'var(--radius-md)',
                  padding: '1.25rem',
                  marginBottom: '1.5rem',
                  textAlign: 'center'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                    <Unlock size={24} color="var(--color-vacant)" />
                    <strong style={{ fontSize: '1.3rem', color: 'var(--color-vacant)' }}>
                      BOOM BARRIER UNLOCKED & OPEN!
                    </strong>
                  </div>
                  <p style={{ color: 'var(--text-main)', fontSize: '0.95rem', margin: 0, fontWeight: 600 }}>
                    {kioskAuthResult.message}
                  </p>
                </div>
              )}

              {/* Dynamic Challenge QR Display */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '1.5rem 0' }}>
                <div style={{
                  background: '#0b101b',
                  padding: '1.25rem',
                  borderRadius: '16px',
                  border: '2px solid rgba(14, 165, 233, 0.5)',
                  boxShadow: '0 8px 30px rgba(14, 165, 233, 0.25)',
                  marginBottom: '1rem',
                  display: 'inline-block'
                }}>
                  {currentChallenge ? (
                    <QRCodeSVG
                      value={JSON.stringify({
                        protocol: 'APS_GATE_V1',
                        gateId: gateInfo?.gateId,
                        type: gateInfo?.type,
                        nonce: currentChallenge.nonce,
                        expiresAt: currentChallenge.expiresAt
                      })}
                      size={210}
                      level="M"
                      bgColor="#0b101b"
                      fgColor="#38bdf8"
                    />
                  ) : (
                    <div style={{ width: '210px', height: '210px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)' }}>
                      <span>Generating QR...</span>
                    </div>
                  )}
                </div>

                {/* Expiry countdown indicator */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
                  <Clock size={16} color={challengeSecondsLeft < 15 ? 'var(--color-occupied)' : 'var(--accent-ai)'} />
                  <span style={{
                    fontSize: '0.88rem',
                    fontWeight: 700,
                    color: challengeSecondsLeft < 15 ? 'var(--color-occupied)' : 'var(--text-main)'
                  }}>
                    Single-use challenge expires in {challengeSecondsLeft}s
                  </span>
                  <button
                    onClick={() => fetchNewChallenge()}
                    disabled={challengeLoading}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', marginLeft: '0.5rem' }}
                    title="Force refresh new challenge"
                  >
                    <RefreshCw size={12} className={challengeLoading ? 'spin' : ''} />
                    <span>Refresh</span>
                  </button>
                </div>

                {/* Plain Nonce for Quick Driver Copy/Testing */}
                {currentChallenge?.nonce && (
                  <div style={{
                    background: 'var(--bg-secondary)',
                    border: '1px dashed var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.5rem 1rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.75rem',
                    maxWidth: '400px',
                    width: '100%',
                    justifyContent: 'space-between',
                    marginBottom: '1rem'
                  }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>Challenge Nonce:</span>
                    <code style={{ fontSize: '0.88rem', color: 'var(--accent-ai)', fontWeight: 700 }}>
                      {currentChallenge.nonce}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(currentChallenge.nonce);
                        setCopiedNonce(true);
                        setTimeout(() => setCopiedNonce(false), 2000);
                      }}
                      className="btn btn-secondary btn-sm"
                      style={{ fontSize: '0.7rem', padding: '0.2rem 0.4rem' }}
                    >
                      <Copy size={12} />
                      <span>{copiedNonce ? 'Copied!' : 'Copy'}</span>
                    </button>
                  </div>
                )}

                <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', maxWidth: '480px', margin: 0 }}>
                  Drivers approach the boom barrier and scan this QR code on their smartphone in <strong>My Digital Parking Passes</strong>. Their device GPS automatically authorizes entry/exit within <strong>{gateInfo?.radiusMeters || 100}m</strong> of this barrier.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
