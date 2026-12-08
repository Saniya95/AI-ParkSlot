import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  ShieldCheck, 
  Search, 
  Camera, 
  CameraOff, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  Car, 
  Clock, 
  MapPin, 
  Check, 
  RefreshCw,
  ArrowRight,
  ShieldAlert
} from 'lucide-react';
import jsQR from 'jsqr';

export default function ReceiptVerifier({ authToken, onExitCleared }) {
  const [receiptInput, setReceiptInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState(null);
  const [confirmingExit, setConfirmingExit] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Camera QR scanner state
  const [isScanning, setIsScanning] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const scanFrameRef = useRef(null);

  const stopCamera = useCallback(() => {
    if (scanFrameRef.current) {
      cancelAnimationFrame(scanFrameRef.current);
      scanFrameRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((track) => track.stop());
      } catch (err) {
        console.warn('Error stopping camera track:', err);
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {}
    }
    setIsScanning(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const verifyReceiptPayload = async (payload) => {
    setVerifying(true);
    setErrorMessage('');
    setConfirmationMessage('');
    try {
      const res = await fetch('/api/receipts/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      setVerificationResult(data);
    } catch (err) {
      setErrorMessage(err.message || 'Verification network request failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleManualVerify = (e) => {
    e.preventDefault();
    if (!receiptInput.trim()) return;
    verifyReceiptPayload({ receiptNumber: receiptInput.trim() });
  };

  const startCameraScanner = async () => {
    setCameraError('');
    setCameraStarting(true);
    setIsScanning(true);

    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error('Camera access not supported on this device/browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true');
        await videoRef.current.play();
        setCameraStarting(false);
        runScanLoop();
      }
    } catch (err) {
      stopCamera();
      setCameraError(err.message || 'Unable to access camera.');
    }
  };

  const runScanLoop = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || video.readyState < 2) {
      scanFrameRef.current = requestAnimationFrame(runScanLoop);
      return;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;

    if (width > 0 && height > 0) {
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, width, height);

      const hasBarcodeDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;

      if (hasBarcodeDetector) {
        try {
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          detector.detect(canvas)
            .then((barcodes) => {
              if (barcodes && barcodes.length > 0) {
                handleScannedCode(barcodes[0].rawValue);
              } else {
                scanFrameRef.current = requestAnimationFrame(runScanLoop);
              }
            })
            .catch(() => {
              runFallbackJsQR(ctx, width, height);
            });
          return;
        } catch {
          runFallbackJsQR(ctx, width, height);
          return;
        }
      } else {
        runFallbackJsQR(ctx, width, height);
        return;
      }
    }

    scanFrameRef.current = requestAnimationFrame(runScanLoop);
  };

  const runFallbackJsQR = (ctx, width, height) => {
    try {
      const imageData = ctx.getImageData(0, 0, width, height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'dontInvert'
      });
      if (code && code.data) {
        handleScannedCode(code.data);
      } else {
        scanFrameRef.current = requestAnimationFrame(runScanLoop);
      }
    } catch {
      scanFrameRef.current = requestAnimationFrame(runScanLoop);
    }
  };

  const handleScannedCode = (dataString) => {
    stopCamera();
    verifyReceiptPayload({ qrData: dataString });
  };

  const handleConfirmExit = async () => {
    if (!verificationResult?.receipt?._id) return;
    setConfirmingExit(true);
    setErrorMessage('');
    try {
      const res = await fetch('/api/receipts/confirm-exit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ receiptId: verificationResult.receipt._id })
      });
      const data = await res.json();
      if (data.success) {
        setConfirmationMessage(data.message);
        // Refresh verification state
        setVerificationResult({
          success: false,
          status: 'already_used',
          badge: 'GREY',
          message: `ALREADY USED: Exit cleared just now. Barrier opened for ${verificationResult.receipt.vehicleNumber}.`,
          receipt: data.receipt
        });
        if (onExitCleared) onExitCleared();
      } else {
        setErrorMessage(data.message || 'Failed to confirm exit.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Network error confirming exit.');
    } finally {
      setConfirmingExit(false);
    }
  };

  return (
    <div className="card" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
      
      {/* Title */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div style={{ background: 'rgba(14, 165, 233, 0.15)', padding: '0.45rem', borderRadius: '8px' }}>
            <ShieldCheck size={20} color="var(--accent-ai)" />
          </div>
          <div>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, color: 'var(--text-main)' }}>
              Exit Barrier Clearance & Receipt Verifier
            </h3>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
              Scan customer digital receipt QR or enter receipt code to authorize barrier exit
            </span>
          </div>
        </div>

        {isScanning ? (
          <button onClick={stopCamera} className="btn btn-secondary btn-sm" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <CameraOff size={14} />
            <span>Close Scanner</span>
          </button>
        ) : (
          <button onClick={startCameraScanner} className="btn btn-primary btn-sm" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Camera size={14} />
            <span>Scan Receipt QR</span>
          </button>
        )}
      </div>

      {/* Camera Viewport */}
      {isScanning && (
        <div style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '16 / 9',
          maxHeight: '260px',
          background: '#070b14',
          borderRadius: 'var(--radius-sm)',
          overflow: 'hidden',
          marginBottom: '1.25rem',
          border: '2px solid var(--accent-ai)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <video
            ref={videoRef}
            playsInline
            autoPlay
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />

          <div style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none'
          }}>
            <div style={{
              width: '180px',
              height: '180px',
              border: '2px solid var(--accent-ai)',
              borderRadius: '12px',
              boxShadow: '0 0 20px rgba(14, 165, 233, 0.5)'
            }} />
            <span style={{ 
              marginTop: '0.5rem', 
              fontSize: '0.75rem', 
              color: '#ffffff', 
              background: 'rgba(0,0,0,0.6)', 
              padding: '0.2rem 0.5rem', 
              borderRadius: '4px' 
            }}>
              Align customer receipt QR inside frame
            </span>
          </div>
        </div>
      )}

      {cameraError && (
        <div style={{ 
          background: 'rgba(239, 68, 68, 0.15)', 
          border: '1px solid #ef4444', 
          color: '#ef4444', 
          padding: '0.65rem', 
          borderRadius: '8px', 
          fontSize: '0.8rem', 
          marginBottom: '1rem' 
        }}>
          {cameraError}
        </div>
      )}

      {/* Manual Input Form */}
      <form onSubmit={handleManualVerify} style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            value={receiptInput}
            onChange={(e) => setReceiptInput(e.target.value)}
            placeholder="Enter Receipt No. (REC-...) or Booking Code (APS-...)"
            className="input-field"
            style={{ width: '100%', paddingLeft: '2.25rem' }}
          />
        </div>
        <button type="submit" disabled={verifying} className="btn btn-primary" style={{ padding: '0 1.25rem', whiteSpace: 'nowrap' }}>
          {verifying ? 'Verifying...' : 'Verify Pass'}
        </button>
      </form>

      {/* Error Message */}
      {errorMessage && (
        <div style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#ef4444', padding: '0.75rem', borderRadius: '8px', fontSize: '0.82rem', marginBottom: '1rem' }}>
          {errorMessage}
        </div>
      )}

      {/* Success Clearance Notification */}
      {confirmationMessage && (
        <div style={{ background: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#10b981', padding: '0.75rem', borderRadius: '8px', fontSize: '0.84rem', marginBottom: '1rem', fontWeight: 600 }}>
          {confirmationMessage}
        </div>
      )}

      {/* Verification Result Display */}
      {verificationResult && (
        <div style={{
          border: `2px solid ${
            verificationResult.badge === 'GREEN' ? '#10b981' :
            verificationResult.badge === 'GREY' ? '#64748b' : '#ef4444'
          }`,
          borderRadius: '12px',
          overflow: 'hidden',
          background: 'var(--bg-secondary)',
          marginTop: '0.75rem'
        }}>
          {/* Status Header Banner */}
          <div style={{
            background: verificationResult.badge === 'GREEN' 
              ? 'linear-gradient(135deg, #059669, #10b981)' 
              : verificationResult.badge === 'GREY'
              ? 'linear-gradient(135deg, #475569, #64748b)'
              : 'linear-gradient(135deg, #dc2626, #ef4444)',
            color: '#ffffff',
            padding: '1rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem'
          }}>
            {verificationResult.badge === 'GREEN' && <CheckCircle2 size={24} />}
            {verificationResult.badge === 'GREY' && <Clock size={24} />}
            {verificationResult.badge === 'RED' && <XCircle size={24} />}
            <div>
              <span style={{ fontSize: '1.05rem', fontWeight: 800, display: 'block', letterSpacing: '-0.01em' }}>
                {verificationResult.badge === 'GREEN' && 'PAYMENT VERIFIED - EXIT CLEARED'}
                {verificationResult.badge === 'GREY' && 'ALREADY USED PASS'}
                {verificationResult.badge === 'RED' && 'PAYMENT PENDING / INVALID'}
              </span>
              <span style={{ fontSize: '0.78rem', opacity: 0.9 }}>
                {verificationResult.message}
              </span>
            </div>
          </div>

          {/* Details Body */}
          {verificationResult.receipt && (
            <div style={{ padding: '1.25rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem', marginBottom: '1rem' }}>
                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block' }}>Vehicle Plate:</span>
                  <span style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    {verificationResult.receipt.vehicleNumber}
                  </span>
                </div>

                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block' }}>Slot & Venue:</span>
                  <span style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Slot {verificationResult.receipt.slotNumber} • {verificationResult.receipt.venueName}
                  </span>
                </div>

                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block' }}>Customer:</span>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)' }}>
                    {verificationResult.receipt.userName} ({verificationResult.receipt.userPhone || 'Registered'})
                  </span>
                </div>

                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block' }}>Financials:</span>
                  <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--accent-ai)' }}>
                    ₹{verificationResult.receipt.totalPaid} Paid (Advance: ₹{verificationResult.receipt.advancePaid}, Overtime: ₹{verificationResult.receipt.overtimeFee})
                  </span>
                </div>
              </div>

              {/* Clearance Action Button (Enabled only when GREEN) */}
              {verificationResult.badge === 'GREEN' && !verificationResult.receipt.exitCleared && (
                <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border-subtle)', paddingTop: '1rem' }}>
                  <button
                    onClick={handleConfirmExit}
                    disabled={confirmingExit}
                    className="btn btn-success"
                    style={{
                      width: '100%',
                      padding: '0.75rem',
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem',
                      fontSize: '0.95rem'
                    }}
                  >
                    <Check size={18} />
                    <span>{confirmingExit ? 'Opening Barrier...' : 'Authorize Barrier Lift & Confirm Departure'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
