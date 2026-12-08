import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  QrCode,
  Car,
  Clock,
  MapPin,
  CheckCircle,
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
  Radio,
  X,
  Key,
  Check,
  Camera,
  CameraOff,
  ScanLine,
  FileText,
  Receipt as ReceiptIcon
} from 'lucide-react';
import jsQR from 'jsqr';
import DigitalReceiptModal from './DigitalReceiptModal';
import ExitPaymentModal from './ExitPaymentModal';

export default function MyBookings({ bookings, onSimulateScan, onRefresh, onCancelBooking, currentUser, authToken }) {
  // GPS Gate Authorization Modal state
  const [activeGpsModalBooking, setActiveGpsModalBooking] = useState(null);
  const [gpsActionType, setGpsActionType] = useState('entry'); // 'entry' | 'exit'
  const [challengeInput, setChallengeInput] = useState('');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsStatusText, setGpsStatusText] = useState('');
  const [gpsError, setGpsError] = useState('');
  const [gpsErrorDetails, setGpsErrorDetails] = useState(null);
  const [gpsSuccess, setGpsSuccess] = useState('');
  const [gpsDetails, setGpsDetails] = useState(null);

  // Camera QR Scanner state & refs
  const [isScanning, setIsScanning] = useState(false);
  const [showKioskScanner, setShowKioskScanner] = useState(false); // Optional toggle to scan/input physical kiosk challenge
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [scannedGateInfo, setScannedGateInfo] = useState(null); // { gateId, type, scannedAt }

  // Demo GPS Simulator Mode State
  const [isDemoGpsMode, setIsDemoGpsMode] = useState(false);
  const [demoModeAvailable, setDemoModeAvailable] = useState(false);
  const [venueGates, setVenueGates] = useState([]);
  const [selectedDemoGateId, setSelectedDemoGateId] = useState('');
  const [loadingGates, setLoadingGates] = useState(false);

  // Check backend health for demoMode availability
  useEffect(() => {
    fetch('/api/health')
      .then(res => res.json())
      .then(data => {
        if (data?.demoMode) {
          setDemoModeAvailable(true);
        } else {
          setDemoModeAvailable(false);
          setIsDemoGpsMode(false);
        }
      })
      .catch(() => {
        setDemoModeAvailable(false);
      });
  }, []);

  // Customer Exit Parking & Digital Receipt State
  const [exitModalBooking, setExitModalBooking] = useState(null);
  const [exitCalculation, setExitCalculation] = useState(null);
  const [exitLoading, setExitLoading] = useState(false);
  const [pendingGpsExitBooking, setPendingGpsExitBooking] = useState(null);
  const [gpsExitReceipt, setGpsExitReceipt] = useState(null);
  const [viewingReceipt, setViewingReceipt] = useState(null);
  const [receiptLoading, setReceiptLoading] = useState(false);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const scanFrameRef = useRef(null);

  // Camera shutdown and resource cleanup helper
  const stopCamera = useCallback(() => {
    if (scanFrameRef.current) {
      cancelAnimationFrame(scanFrameRef.current);
      scanFrameRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((track) => track.stop());
      } catch (err) {
        console.warn('Error stopping camera stream track:', err);
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // Ignore
      }
    }
    setIsScanning(false);
    setCameraStarting(false);
  }, []);

  // Component unmount cleanup
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const openGpsModalDirectly = async (booking, action) => {
    stopCamera();
    setActiveGpsModalBooking(booking);
    setGpsActionType(action);
    setChallengeInput('');
    setShowKioskScanner(false);
    setIsDemoGpsMode(false);
    setSelectedDemoGateId('');
    setGpsLoading(false);
    setGpsStatusText('');
    setGpsError('');
    setGpsErrorDetails(null);
    setGpsSuccess('');
    setGpsDetails(null);
    setGpsExitReceipt(null);
    setScannedGateInfo(null);
    setCameraError('');

    // If demo environment is detected, fetch registered gates for this booking's venue
    const venueId = booking.venueId?._id || booking.venueId;
    if (venueId && demoModeAvailable) {
      setLoadingGates(true);
      try {
        const res = await fetch(`/api/gate/venue-gates/${venueId}`, {
          headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.gates)) {
            setVenueGates(data.gates);
            const defaultGate = data.gates.find(g => g.type === action) || data.gates[0];
            if (defaultGate) {
              setSelectedDemoGateId(defaultGate.gateId);
            }
          }
        }
      } catch (err) {
        console.warn('Failed to fetch venue gates for demo simulator:', err);
      } finally {
        setLoadingGates(false);
      }
    }
  };

  const handleOpenGpsModal = async (booking, action) => {
    if (action === 'entry') {
      return openGpsModalDirectly(booking, 'entry');
    }

    // For GPS Smart Exit: ALWAYS calculate final bill & require confirmed payment before exit
    setExitLoading(true);
    try {
      const res = await fetch(`/api/bookings/${booking._id}/exit-preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data.message || 'Failed to calculate exit charges.');
        return;
      }

      const due = data.calculation?.amountDue ?? 0;
      if (data.alreadySettled || due <= 0) {
        // Payment already confirmed -> proceed straight to GPS Exit verification
        setPendingGpsExitBooking(null);
        await openGpsModalDirectly(booking, 'exit');
      } else {
        // Show Exit Payment Modal first, then automatically proceed to GPS Exit after payment confirmation
        setPendingGpsExitBooking(booking);
        setExitModalBooking(booking);
        setExitCalculation({
          ...data.calculation,
          cashPending: data.cashPending,
          gatewayConfigured: data.gatewayConfigured,
          razorpayKeyId: data.razorpayKeyId
        });
      }
    } catch (err) {
      alert(err.message || 'Error connecting to exit billing service.');
    } finally {
      setExitLoading(false);
    }
  };

  const handleCloseGpsModal = () => {
    stopCamera();
    setActiveGpsModalBooking(null);
    setShowKioskScanner(false);
    setIsDemoGpsMode(false);
    setSelectedDemoGateId('');
    setGpsStatusText('');
    setGpsError('');
    setGpsErrorDetails(null);
    setGpsSuccess('');
    setGpsExitReceipt(null);
    setScannedGateInfo(null);
    setCameraError('');
  };

  // Exit Parking calculation & settlement handlers
  const handleInitiateExit = async (booking, fromGpsExit = false) => {
    setExitLoading(true);
    setExitModalBooking(booking);
    setExitCalculation(null);
    if (fromGpsExit) {
      setPendingGpsExitBooking(booking);
    } else {
      setPendingGpsExitBooking(null);
    }
    try {
      const res = await fetch(`/api/bookings/${booking._id}/exit-preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        }
      });
      const data = await res.json();
      const due = data.calculation?.amountDue ?? 0;
      if ((data.alreadySettled || (data.success && due <= 0)) && data.receipt) {
        setExitModalBooking(null);
        if (fromGpsExit) {
          setPendingGpsExitBooking(null);
          await openGpsModalDirectly(booking, 'exit');
        } else {
          setViewingReceipt(data.receipt);
        }
        return;
      }
      if (data.success && data.calculation) {
        setExitCalculation({
          ...data.calculation,
          cashPending: data.cashPending,
          gatewayConfigured: data.gatewayConfigured,
          razorpayKeyId: data.razorpayKeyId
        });
      } else {
        alert(data.message || 'Failed to calculate exit charges.');
        setExitModalBooking(null);
      }
    } catch (err) {
      alert(err.message || 'Error connecting to exit preview service.');
      setExitModalBooking(null);
    } finally {
      setExitLoading(false);
    }
  };

  const handleRefreshExitPreview = async (booking) => {
    const res = await fetch(`/api/bookings/${booking._id}/exit-preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
      }
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Failed to check payment confirmation status.');
    }

    const due = data.calculation?.amountDue ?? 0;
    if (data.alreadySettled || due <= 0) {
      if (onRefresh) onRefresh();
      const targetBooking = data.booking || booking;
      const shouldOpenGps = Boolean(pendingGpsExitBooking);
      setExitModalBooking(null);
      setExitCalculation(null);
      setPendingGpsExitBooking(null);

      if (shouldOpenGps) {
        await openGpsModalDirectly(targetBooking, 'exit');
      } else if (data.receipt) {
        setViewingReceipt(data.receipt);
      }
      return;
    }

    setExitCalculation({
      ...data.calculation,
      cashPending: data.cashPending,
      gatewayConfigured: data.gatewayConfigured,
      razorpayKeyId: data.razorpayKeyId
    });
    if (onRefresh) onRefresh();
  };

  const handleConfirmExitSettlement = async (settlementPayload) => {
    const res = await fetch(`/api/bookings/${settlementPayload.bookingId}/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify(settlementPayload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Exit settlement failed.');
    }

    if (onRefresh) onRefresh();

    const shouldContinueToGps = Boolean(pendingGpsExitBooking);
    const gpsTarget = data.booking || pendingGpsExitBooking;
    setExitModalBooking(null);
    setExitCalculation(null);
    setPendingGpsExitBooking(null);

    if (shouldContinueToGps && gpsTarget) {
      await openGpsModalDirectly(gpsTarget, 'exit');
    } else if (data.receipt) {
      setViewingReceipt(data.receipt);
    }
  };

  const handleViewReceipt = async (bookingId) => {
    setReceiptLoading(true);
    try {
      const res = await fetch(`/api/bookings/${bookingId}/receipt`, {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success && data.receipt) {
        setViewingReceipt(data.receipt);
      } else {
        alert(data.message || 'No digital receipt found for this booking.');
      }
    } catch (err) {
      alert(err.message || 'Failed to fetch receipt.');
    } finally {
      setReceiptLoading(false);
    }
  };

  // Dedicated GPS authorization trigger
  // For direct customer entry/exit: directly verifies customer device GPS coordinates without requiring a kiosk QR/nonce.
  // When explicitNonce or challengeInput is provided: uses the kiosk challenge authorization endpoint.
  const triggerGpsAuthorization = (explicitNonce) => {
    // Immediately release camera hardware if open
    stopCamera();

    const isDirectAction = !explicitNonce && !challengeInput.trim();
    const isDirectEntry = gpsActionType === 'entry' && isDirectAction;
    const isDirectExit = gpsActionType === 'exit' && isDirectAction;

    const rawNonce = (typeof explicitNonce === 'string' && explicitNonce.trim())
      ? explicitNonce.trim()
      : challengeInput.trim();

    if (!isDirectAction && !rawNonce) {
      setGpsError(
        gpsActionType === 'entry'
          ? 'Please enter or scan the dynamic challenge code from the Gate Kiosk, or click Verify GPS Entry.'
          : 'Please enter or scan the dynamic challenge code from the Gate Kiosk, or click Verify GPS Exit.'
      );
      return;
    }

    // Extract plain nonce if the customer scanned/pasted raw JSON QR data
    let cleanNonce = rawNonce;
    if (rawNonce) {
      try {
        const parsed = JSON.parse(cleanNonce);
        if (parsed.nonce) {
          cleanNonce = parsed.nonce;
        }
      } catch {
        // Input is already plain nonce string
      }
    }

    // If in Demo GPS Simulator mode, simulate arrival at the selected registered gate directly
    if (isDemoGpsMode) {
      const targetGate = venueGates.find(g => g.gateId === selectedDemoGateId) || venueGates.find(g => g.type === gpsActionType) || venueGates[0];
      if (!targetGate) {
        setGpsError('Please select a registered gate terminal for the demo simulation.');
        return;
      }

      setGpsLoading(true);
      setGpsError('');
      setGpsErrorDetails(null);
      setGpsSuccess('');
      setGpsStatusText(`[SIMULATOR] Simulating arrival at ${targetGate.name} (${targetGate.gateId})...`);

      const endpoint = gpsActionType === 'entry' ? '/api/gate/customer-gps-entry' : '/api/gate/customer-gps-exit';
      const requestBody = {
        bookingId: activeGpsModalBooking._id,
        latitude: targetGate.latitude,
        longitude: targetGate.longitude,
        accuracy: 10, // Simulated crisp GPS lock
        isSimulated: true,
        simulatedGateId: targetGate.gateId
      };

      (async () => {
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
            },
            body: JSON.stringify(requestBody)
          });

          const contentType = res.headers.get('content-type') || '';
          let data = null;

          if (contentType.includes('application/json')) {
            data = await res.json();
          } else {
            const rawText = await res.text();
            let cleanMsg = `Server returned HTTP ${res.status} (${res.statusText || 'Error'})`;
            if (rawText.includes('Cannot POST') || rawText.includes('Cannot GET')) {
              const match = rawText.match(/<pre>(.*?)<\/pre>/i);
              cleanMsg = match ? match[1].replace(/<[^>]+>/g, '').trim() : cleanMsg;
            }
            throw new Error(cleanMsg);
          }

          if (res.ok && data.success) {
            setGpsSuccess(data.message);
            setGpsDetails(data.verification);
            if (data.receipt) setGpsExitReceipt(data.receipt);
            setGpsStatusText('');
            if (onRefresh) onRefresh();
          } else if (res.status === 402) {
            const targetBooking = activeGpsModalBooking;
            handleCloseGpsModal();
            handleInitiateExit(targetBooking, true);
          } else {
            setGpsError(data.message || `Gate authorization failed (HTTP ${res.status}).`);
            setGpsErrorDetails(data.details || null);
            setGpsStatusText('');
          }
        } catch (err) {
          setGpsError(err.message || 'Network error during gate authorization.');
          setGpsErrorDetails(null);
          setGpsStatusText('');
        } finally {
          setGpsLoading(false);
        }
      })();
      return;
    }

    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser.');
      return;
    }

    setGpsLoading(true);
    setGpsError('');
    setGpsErrorDetails(null);
    setGpsSuccess('');
    setGpsStatusText('Requesting fresh high-accuracy device GPS position...');

    // Geolocation options: maximumAge: 0 forces the browser/OS to bypass cached positions
    // enableHighAccuracy: true requests GPS satellite/Wi-Fi positioning rather than cell/IP estimates
    // timeout: up to 60 seconds as required for challenging mobile GPS environments
    const geoOptions = {
      enableHighAccuracy: true,
      timeout: 60000,
      maximumAge: 0
    };

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const gateLabel = gpsActionType === 'exit' ? 'exit barrier' : 'entrance barrier';
        setGpsStatusText(`GPS location acquired (±${Math.round(accuracy)}m). Verifying proximity with venue ${gateLabel}...`);

        try {
          // Route to direct customer GPS entry, direct customer GPS exit, or challenge authorization endpoint
          let endpoint = '/api/gate/authorize';
          if (isDirectEntry) endpoint = '/api/gate/customer-gps-entry';
          else if (isDirectExit) endpoint = '/api/gate/customer-gps-exit';

          const requestBody = isDirectAction ? {
            bookingId: activeGpsModalBooking._id,
            latitude,
            longitude,
            accuracy
          } : {
            bookingId: activeGpsModalBooking._id,
            nonce: cleanNonce,
            latitude,
            longitude,
            accuracy,
            action: gpsActionType
          };

          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
            },
            body: JSON.stringify(requestBody)
          });

          const contentType = res.headers.get('content-type') || '';
          let data = null;

          if (contentType.includes('application/json')) {
            data = await res.json();
          } else {
            const rawText = await res.text();
            // If the server returned an HTML error page (e.g. 404 or 502), extract clean message
            let cleanMsg = `Server returned HTTP ${res.status} (${res.statusText || 'Error'})`;
            if (rawText.includes('Cannot POST') || rawText.includes('Cannot GET')) {
              const match = rawText.match(/<pre>(.*?)<\/pre>/i);
              cleanMsg = match ? match[1].replace(/<[^>]+>/g, '').trim() : cleanMsg;
            }
            throw new Error(cleanMsg);
          }

          if (res.ok && data.success) {
            setGpsSuccess(data.message);
            setGpsDetails(data.verification);
            if (data.receipt) setGpsExitReceipt(data.receipt);
            setGpsStatusText('');
            if (onRefresh) onRefresh();
          } else if (res.status === 402) {
            const targetBooking = activeGpsModalBooking;
            handleCloseGpsModal();
            handleInitiateExit(targetBooking, true);
          } else {
            setGpsError(data.message || `Gate authorization failed (HTTP ${res.status}).`);
            setGpsErrorDetails(data.details || null);
            setGpsStatusText('');
          }
        } catch (err) {
          setGpsError(err.message || 'Network error during gate authorization.');
          setGpsErrorDetails(null);
          setGpsStatusText('');
        } finally {
          setGpsLoading(false);
        }
      },
      (geoErr) => {
        setGpsLoading(false);
        setGpsStatusText('');
        setGpsErrorDetails(null);
        if (geoErr.code === 1) {
          setGpsError('Location permission denied. Please allow location access in your browser to verify gate proximity.');
        } else if (geoErr.code === 2) {
          setGpsError('GPS position unavailable. Please ensure high-accuracy device location is enabled.');
        } else {
          setGpsError('GPS location request timed out. Please try again.');
        }
      },
      geoOptions
    );
  };

  const handleAuthorizeWithGps = () => {
    triggerGpsAuthorization();
  };

  // QR Decoder callback with validation and instant GPS trigger
  const handleQrDetected = (rawQrData) => {
    stopCamera();
    let nonce = '';
    let gateId = '';
    let gateType = '';

    try {
      const parsed = JSON.parse(rawQrData);

      // Validate protocol
      if (parsed.protocol && parsed.protocol !== 'APS_GATE_V1') {
        setGpsError(`Unsupported QR protocol "${parsed.protocol}". Expected APS_GATE_V1.`);
        return;
      }

      // Validate challenge expiration (with 5-second buffer to accommodate customer device clock skew)
      if (parsed.expiresAt) {
        const expTime = new Date(parsed.expiresAt).getTime();
        if (Number.isFinite(expTime) && (expTime + 5000) < Date.now()) {
          setGpsError('The scanned kiosk QR code has expired. Please look at the screen and scan the refreshed QR code.');
          return;
        }
      }

      // Validate barrier direction matching action (entry vs exit)
      if (parsed.type && parsed.type !== gpsActionType) {
        setGpsError(
          `This QR code is for an ${parsed.type.toUpperCase()} barrier, but this parking pass requires ${gpsActionType.toUpperCase()} authorization. Please scan the correct terminal.`
        );
        return;
      }

      nonce = parsed.nonce || '';
      gateId = parsed.gateId || '';
      gateType = parsed.type || '';
    } catch {
      // Plain text nonce fallback
      nonce = rawQrData.trim();
    }

    if (!nonce) {
      setGpsError('Invalid QR code: missing security challenge nonce.');
      return;
    }

    // Populate the manual input field
    setChallengeInput(nonce);

    // Display scanned gate metadata without trusting client coordinates
    if (gateId || gateType) {
      setScannedGateInfo({
        gateId: gateId || 'Kiosk Terminal',
        type: gateType || gpsActionType,
        scannedAt: Date.now()
      });
    }

    // Trigger existing GPS authorization logic immediately
    triggerGpsAuthorization(nonce);
  };

  // Real-time camera stream request & frame scanning loop
  const startCamera = async () => {
    setCameraError('');
    setGpsError('');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera access is not supported by your browser or environment. Please enter the challenge code manually.');
      return;
    }

    setCameraStarting(true);
    setIsScanning(true);

    try {
      let stream = null;
      try {
        // Prefer rear/environment camera for physical kiosk QR scanning on phones
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
      } catch (idealErr) {
        console.warn('Ideal facingMode constraint failed, falling back to basic video constraint:', idealErr);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.muted = true;
        await videoRef.current.play();
        setCameraStarting(false);
        startScanningLoop();
      }
    } catch (err) {
      stopCamera();
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError('Camera permission was denied. Please allow camera permissions in your browser, or enter the challenge code manually.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError('No camera found on your device. Please use manual challenge entry.');
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        setCameraError('Camera is currently in use by another application or tab. Please free the camera or use manual code entry.');
      } else {
        setCameraError(`Camera error: ${err.message || 'Unable to access camera.'}`);
      }
    }
  };

  const startScanningLoop = () => {
    let nativeDetector = null;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        nativeDetector = null;
      }
    }

    const tick = async () => {
      const video = videoRef.current;
      if (!video || !streamRef.current) {
        return;
      }

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        let detectedRawValue = null;

        // Path 1: Fast Native BarcodeDetector (Chrome/Edge/Android)
        if (nativeDetector) {
          try {
            const barcodes = await nativeDetector.detect(video);
            if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
              detectedRawValue = barcodes[0].rawValue;
            }
          } catch {
            // Native detector error -> fall through to jsQR
          }
        }

        // Path 2: Reliable fallback with jsQR (Universal cross-browser)
        if (!detectedRawValue && canvasRef.current) {
          try {
            const canvas = canvasRef.current;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
              }
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const result = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'dontInvert'
              });
              if (result && result.data) {
                detectedRawValue = result.data;
              }
            }
          } catch (canvasErr) {
            console.warn('Canvas QR processing error:', canvasErr);
          }
        }

        if (detectedRawValue) {
          handleQrDetected(detectedRawValue);
          return;
        }
      }

      scanFrameRef.current = requestAnimationFrame(tick);
    };

    scanFrameRef.current = requestAnimationFrame(tick);
  };
  if (!bookings || bookings.length === 0) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '3.5rem 1.5rem' }}>
        <QrCode size={48} color="var(--text-dim)" style={{ margin: '0 auto 1rem', display: 'block' }} />
        <h3 style={{ fontSize: '1.25rem', color: 'var(--text-main)', marginBottom: '0.5rem' }}>
          No Active Parking Passes Yet
        </h3>
        <p style={{ color: 'var(--text-dim)', maxWidth: '450px', margin: '0 auto 1.5rem', fontSize: '0.9rem' }}>
          Explore destinations like District Hospital or Metropolis Mall and reserve a slot while sitting comfortably at home!
        </p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            My Digital Parking Passes
          </h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-dim)', margin: 0 }}>
            Your dedicated Entry and Exit QR codes for automated barrier verification.
          </p>
        </div>
        <button onClick={onRefresh} className="btn btn-secondary btn-sm">
          <RefreshCw size={14} />
          <span>Refresh Passes</span>
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        {bookings.map((b) => {
          const isActive = b.status === 'active';
          const isBooked = b.status === 'booked';
          const isCompleted = b.status === 'completed';
          const isCancelled = b.status === 'cancelled';

          return (
            <div
              key={b._id}
              className="card"
              style={{
                background: isActive
                  ? 'linear-gradient(135deg, rgba(14, 165, 233, 0.08), rgba(22, 28, 43, 0.95))'
                  : 'var(--bg-card)',
                borderColor: isActive ? 'rgba(14, 165, 233, 0.4)' : 'var(--border-subtle)',
                padding: '1.5rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '1rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.25rem' }}>
                    <span style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)' }}>
                      Slot {b.slotNumber}
                    </span>
                    <span className={`badge ${isActive ? 'badge-occupied' : isBooked ? 'badge-reserved' : isCompleted ? 'badge-vacant' : 'badge-maint'
                      }`}>
                      {isActive ? '● Currently Parked' : isBooked ? 'Upcoming Reserved' : isCompleted ? 'Completed' : 'Cancelled'}
                    </span>
                    <span className="badge badge-ai" style={{ fontFamily: 'monospace' }}>
                      {b.bookingCode}
                    </span>
                  </div>
                  <p style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', color: 'var(--text-dim)', margin: 0 }}>
                    <MapPin size={14} />
                    <span>{b.venueId?.name || 'Selected Venue'}</span>
                  </p>
                </div>

                <div style={{ textAlign: 'right' }}>
                  {(() => {
                    const isPaid = b.paymentStatus === 'paid' || b.paymentStatus === 'settled';
                    const isPendingCash = b.paymentStatus === 'pending' && b.paymentMethod === 'CASH';
                    const isFailedPay = b.paymentStatus === 'failed';

                    return (
                      <>
                        <div style={{
                          fontSize: '1.1rem',
                          fontWeight: 800,
                          color: isPaid ? 'var(--color-vacant)' : isFailedPay ? '#ef4444' : '#f59e0b'
                        }}>
                          {isPaid ? '' : 'Est. '}₹{b.finalAmount || b.totalAmount}
                        </div>
                        <span style={{
                          fontSize: '0.75rem',
                          color: isPaid ? 'var(--text-dim)' : isFailedPay ? '#ef4444' : '#f59e0b',
                          fontWeight: isPaid ? 400 : 600
                        }}>
                          {isCancelled
                            ? (b.paymentStatus === 'refunded' ? 'Cancelled & Refunded' : 'Cancelled')
                            : isPaid
                              ? `Paid via ${b.paymentMethod || 'RAZORPAY'}`
                              : isPendingCash
                                ? 'Cash Pending Staff Confirmation'
                                : isFailedPay
                                  ? 'Payment Failed – Retry at Exit'
                                  : isBooked
                                    ? 'Unpaid – Reserved'
                                    : 'Payment Due at Exit'}
                        </span>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Pass Content: Left Details, Right Dual QRs */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem', alignItems: 'center' }}>

                {/* Booking info details */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', fontSize: '0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Driver Name:</span>
                    <strong style={{ color: 'var(--text-main)' }}>{b.userName}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Vehicle Plate:</span>
                    <strong style={{ color: 'var(--accent-ai)', fontFamily: 'monospace' }}>{b.vehicleNumber}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Vehicle Type:</span>
                    <span style={{ color: 'var(--text-main)', textTransform: 'capitalize' }}>{b.vehicleType}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Reserved Window:</span>
                    <span style={{ color: 'var(--text-main)' }}>
                      {new Date(b.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({b.estimatedHours} hrs)
                    </span>
                  </div>
                  {b.checkInTime && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <span style={{ color: 'var(--text-dim)' }}>Gate Check-In:</span>
                      <span style={{ color: 'var(--color-vacant)' }}>
                        {new Date(b.checkInTime).toLocaleTimeString()}
                      </span>
                    </div>
                  )}
                  {b.checkOutTime && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <span style={{ color: 'var(--text-dim)' }}>Gate Check-Out:</span>
                      <span style={{ color: 'var(--color-occupied)' }}>
                        {new Date(b.checkOutTime).toLocaleTimeString()}
                      </span>
                    </div>
                  )}
                </div>

                {/* DUAL QR DISPLAY & SIMULATE BUTTONS */}
                <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>

                  {/* Entry QR Container */}
                  <div style={{
                    background: 'var(--bg-secondary)',
                    border: '1px solid rgba(16, 185, 129, 0.4)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem',
                    textAlign: 'center',
                    maxWidth: '180px',
                    opacity: isCompleted || isCancelled ? 0.4 : 1
                  }}>
                    <span className="badge badge-vacant" style={{ fontSize: '0.65rem', marginBottom: '0.5rem' }}>
                      ENTRY QR
                    </span>
                    {b.entryQrImage && (
                      <img src={b.entryQrImage} alt="Entry QR" style={{ width: '110px', height: '110px', borderRadius: '6px', margin: '0 auto', display: 'block' }} />
                    )}
                    {currentUser?.role === 'admin' ? (
                      <button
                        onClick={() => onSimulateScan('entry', b)}
                        disabled={isActive || isCompleted || isCancelled}
                        className="btn btn-success btn-sm"
                        style={{ marginTop: '0.65rem', width: '100%', fontSize: '0.72rem', padding: '0.35rem 0.5rem' }}
                      >
                        {isActive ? 'Entered' : 'Simulate Entry'}
                      </button>
                    ) : (
                      <span style={{ display: 'block', marginTop: '0.5rem', fontSize: '0.72rem', color: isActive ? 'var(--color-vacant)' : 'var(--text-dim)' }}>
                        {isActive ? '✓ Checked In' : isCompleted ? 'Completed' : 'Scan at Entry Gate'}
                      </span>
                    )}
                  </div>

                  {/* Exit QR Container */}
                  <div style={{
                    background: 'var(--bg-secondary)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem',
                    textAlign: 'center',
                    maxWidth: '180px',
                    opacity: isCompleted || isCancelled ? 0.4 : 1
                  }}>
                    <span className="badge badge-occupied" style={{ fontSize: '0.65rem', marginBottom: '0.5rem' }}>
                      EXIT QR
                    </span>
                    {b.exitQrImage && (
                      <img src={b.exitQrImage} alt="Exit QR" style={{ width: '110px', height: '110px', borderRadius: '6px', margin: '0 auto', display: 'block' }} />
                    )}
                    {currentUser?.role === 'admin' ? (
                      <button
                        onClick={() => onSimulateScan('exit', b)}
                        disabled={!isActive}
                        className="btn btn-danger btn-sm"
                        style={{ marginTop: '0.65rem', width: '100%', fontSize: '0.72rem', padding: '0.35rem 0.5rem' }}
                      >
                        {isCompleted ? 'Exited' : 'Simulate Exit'}
                      </button>
                    ) : (
                      <span style={{ display: 'block', marginTop: '0.5rem', fontSize: '0.72rem', color: isCompleted ? 'var(--color-vacant)' : isActive ? 'var(--color-occupied)' : 'var(--text-dim)' }}>
                        {isCompleted ? '✓ Completed' : isActive ? 'Scan at Exit Gate' : 'Awaiting Entry'}
                      </span>
                    )}
                  </div>

                </div>

              </div>

              {/* GPS Smart Gate Authorization Action Bar */}
              {(isBooked || isActive) && (
                <div style={{
                  marginTop: '1.25rem',
                  padding: '0.85rem 1rem',
                  background: 'rgba(14, 165, 233, 0.06)',
                  border: '1px solid rgba(14, 165, 233, 0.25)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.75rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <MapPin size={16} color="var(--accent-ai)" />
                    <div>
                      <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', display: 'block' }}>
                        {isBooked ? 'Arriving at Entrance Barrier?' : 'At Exit Barrier?'}
                      </strong>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                        {isBooked
                          ? 'Authorize barrier open automatically using your phone GPS location.'
                          : 'Authorize barrier open & settle parking duration using your phone GPS.'}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {isActive && (
                      <button
                        onClick={() => handleInitiateExit(b)}
                        className="btn btn-warning btn-sm"
                        style={{
                          padding: '0.45rem 0.85rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          background: 'linear-gradient(135deg, #d97706, #f59e0b)',
                          color: '#ffffff',
                          border: 'none',
                          fontWeight: 700
                        }}
                      >
                        <FileText size={14} />
                        <span>Exit Parking & Receipt</span>
                      </button>
                    )}

                    <button
                      onClick={() => handleOpenGpsModal(b, isBooked ? 'entry' : 'exit')}
                      className={`btn ${isBooked ? 'btn-success' : 'btn-danger'} btn-sm`}
                      style={{ padding: '0.45rem 0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                    >
                      <Radio size={14} />
                      <span>{isBooked ? 'GPS Smart Entry' : 'GPS Smart Exit'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Completed Booking: Digital Receipt Action Bar */}
              {isCompleted && (
                <div style={{
                  marginTop: '1.25rem',
                  padding: '0.75rem 1rem',
                  background: 'rgba(16, 185, 129, 0.06)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.75rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <CheckCircle size={16} color="var(--color-vacant)" />
                    <div>
                      <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', display: 'block' }}>
                        Parking Completed • Exit Cleared
                      </strong>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                        Slot {b.slotNumber} • Total Paid: ₹{b.finalAmount || b.totalAmount}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => handleViewReceipt(b._id)}
                    disabled={receiptLoading}
                    className="btn btn-secondary btn-sm"
                    style={{ padding: '0.45rem 0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                  >
                    <FileText size={14} />
                    <span>View Digital Receipt</span>
                  </button>
                </div>
              )}

              {/* Cancel Button if upcoming */}
              {isBooked && (
                <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    onClick={() => onCancelBooking(b._id)}
                    className="btn btn-secondary btn-sm"
                    style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                  >
                    {(b.paidAmount > 0 || b.paymentStatus === 'paid' || b.paymentStatus === 'settled')
                      ? 'Cancel Booking & Refund'
                      : 'Cancel Reservation'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* GPS GATE AUTHORIZATION MODAL */}
      {activeGpsModalBooking && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '1rem'
        }}>
          <div className="card" style={{
            maxWidth: '480px',
            width: '100%',
            background: 'var(--bg-card)',
            border: '1px solid rgba(14, 165, 233, 0.4)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)',
            padding: '1.5rem',
            borderRadius: 'var(--radius-md)'
          }}>
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <div style={{ background: 'rgba(14, 165, 233, 0.2)', padding: '0.4rem', borderRadius: '6px' }}>
                  <Radio size={18} color="var(--accent-ai)" />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                    {gpsActionType === 'entry' ? 'GPS Smart Gate Entry' : 'GPS Smart Gate Exit'}
                  </h3>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                    Slot {activeGpsModalBooking.slotNumber} • {activeGpsModalBooking.vehicleNumber}
                  </span>
                </div>
              </div>
              <button
                onClick={handleCloseGpsModal}
                style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: '0.25rem' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Content */}
            {gpsSuccess ? (
              <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                <div style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  background: 'rgba(16, 185, 129, 0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 1rem',
                  border: '2px solid var(--color-vacant)'
                }}>
                  <Check size={28} color="var(--color-vacant)" />
                </div>
                <h4 style={{ fontSize: '1.2rem', color: 'var(--color-vacant)', fontWeight: 800, marginBottom: '0.5rem' }}>
                  BARRIER UNLOCKED!
                </h4>
                <p style={{ fontSize: '0.88rem', color: 'var(--text-main)', marginBottom: '1rem' }}>
                  {gpsSuccess}
                </p>
                {gpsDetails && (
                  <div style={{ background: 'var(--bg-secondary)', padding: '0.65rem', borderRadius: 'var(--radius-sm)', fontSize: '0.78rem', color: 'var(--text-dim)', marginBottom: '1.25rem' }}>
                    📍 Geofence verified: You were <strong>{gpsDetails.distanceMeters}m</strong> from the {gpsDetails.gateName || 'barrier'} (allowed: within {gpsDetails.allowedRadiusMeters}m).
                  </div>
                )}
                {gpsExitReceipt && (
                  <button
                    onClick={() => {
                      const rec = gpsExitReceipt;
                      handleCloseGpsModal();
                      setViewingReceipt(rec);
                    }}
                    className="btn btn-secondary"
                    style={{ width: '100%', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem' }}
                  >
                    <FileText size={16} />
                    <span>View Digital Receipt</span>
                  </button>
                )}
                <button onClick={handleCloseGpsModal} className="btn btn-primary" style={{ width: '100%' }}>
                  Done
                </button>
              </div>
            ) : (
              <div>
                {/* Demo Mode GPS Simulator Selector (Available only in local demo environment) */}
                {demoModeAvailable && (
                  <div style={{
                    marginBottom: '1rem',
                    padding: '0.65rem 0.85rem',
                    background: isDemoGpsMode ? 'rgba(245, 158, 11, 0.12)' : 'rgba(255, 255, 255, 0.04)',
                    border: `1px solid ${isDemoGpsMode ? 'rgba(245, 158, 11, 0.4)' : 'var(--border-subtle)'}`,
                    borderRadius: 'var(--radius-sm)'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 700, color: isDemoGpsMode ? '#f59e0b' : 'var(--text-main)' }}>
                          Demo GPS Simulator
                        </span>
                        <span style={{
                          fontSize: '0.65rem',
                          background: isDemoGpsMode ? '#f59e0b' : 'var(--border-subtle)',
                          color: isDemoGpsMode ? '#000' : 'var(--text-dim)',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          fontWeight: 800,
                          letterSpacing: '0.04em'
                        }}>
                          LOCAL DEMO
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.35rem' }}>
                        <button
                          type="button"
                          onClick={() => setIsDemoGpsMode(false)}
                          style={{
                            fontSize: '0.72rem',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            border: !isDemoGpsMode ? '1px solid var(--accent-ai)' : '1px solid transparent',
                            background: !isDemoGpsMode ? 'rgba(14, 165, 233, 0.2)' : 'transparent',
                            color: !isDemoGpsMode ? 'var(--accent-ai)' : 'var(--text-dim)',
                            cursor: 'pointer',
                            fontWeight: !isDemoGpsMode ? 700 : 400
                          }}
                        >
                          Real GPS (Default)
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsDemoGpsMode(true)}
                          style={{
                            fontSize: '0.72rem',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            border: isDemoGpsMode ? '1px solid #f59e0b' : '1px solid transparent',
                            background: isDemoGpsMode ? 'rgba(245, 158, 11, 0.2)' : 'transparent',
                            color: isDemoGpsMode ? '#f59e0b' : 'var(--text-dim)',
                            cursor: 'pointer',
                            fontWeight: isDemoGpsMode ? 700 : 400
                          }}
                        >
                          Simulator Mode
                        </button>
                      </div>
                    </div>

                    {isDemoGpsMode && (
                      <div style={{ marginTop: '0.65rem', paddingTop: '0.5rem', borderTop: '1px dashed rgba(245, 158, 11, 0.3)' }}>
                        <div style={{
                          fontSize: '0.72rem',
                          color: '#f59e0b',
                          fontWeight: 700,
                          marginBottom: '0.45rem',
                          letterSpacing: '0.03em'
                        }}>
                          ⚠️ SIMULATED GPS – DEMONSTRATION ONLY
                        </div>
                        <p style={{ fontSize: '0.74rem', color: 'var(--text-dim)', margin: '0 0 0.5rem 0' }}>
                          Simulate vehicle arriving directly at a registered gate of <strong>{activeGpsModalBooking.venueId?.name || 'Selected Venue'}</strong> without physical travel:
                        </p>

                        {loadingGates ? (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', padding: '0.25rem 0' }}>
                            Loading registered gates...
                          </div>
                        ) : venueGates.length > 0 ? (
                          <div>
                            <select
                              value={selectedDemoGateId}
                              onChange={(e) => setSelectedDemoGateId(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '0.4rem 0.5rem',
                                fontSize: '0.78rem',
                                background: 'var(--bg-secondary)',
                                color: 'var(--text-main)',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '4px',
                                outline: 'none'
                              }}
                            >
                              {venueGates.map((g) => (
                                <option key={g.gateId} value={g.gateId}>
                                  [{g.type.toUpperCase()}] {g.name} ({g.gateId}) – ({g.latitude?.toFixed(4)}, {g.longitude?.toFixed(4)})
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div style={{ fontSize: '0.75rem', color: '#ef4444' }}>
                            No registered gates found for this venue.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Primary Direct GPS Entry / Exit Workflow Notice */}
                {!showKioskScanner ? (
                  <div style={{
                    background: isDemoGpsMode
                      ? 'rgba(245, 158, 11, 0.08)'
                      : gpsActionType === 'entry' ? 'rgba(14, 165, 233, 0.08)' : 'rgba(239, 68, 68, 0.08)',
                    border: `1px solid ${isDemoGpsMode ? 'rgba(245, 158, 11, 0.3)' : gpsActionType === 'entry' ? 'rgba(14, 165, 233, 0.25)' : 'rgba(239, 68, 68, 0.25)'}`,
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.9rem 1rem',
                    marginBottom: '1.2rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
                      <MapPin size={16} color={isDemoGpsMode ? '#f59e0b' : gpsActionType === 'entry' ? 'var(--accent-ai)' : '#ef4444'} />
                      <strong style={{ fontSize: '0.88rem', color: 'var(--text-main)' }}>
                        {isDemoGpsMode
                          ? `Simulated GPS Gate ${gpsActionType === 'entry' ? 'Entry' : 'Exit'}`
                          : (gpsActionType === 'entry' ? 'Instant GPS Gate Entry Verification' : 'Instant GPS Gate Exit Verification')}
                      </strong>
                    </div>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', margin: 0, lineHeight: 1.45 }}>
                      {isDemoGpsMode
                        ? `Click below to simulate vehicle coordinates directly at the selected registered ${gpsActionType.toUpperCase()} gate for faculty demonstration.`
                        : (gpsActionType === 'entry'
                          ? 'When you arrive at the parking entrance gate, click below to verify your device location. No kiosk QR scanning or code entry required!'
                          : 'When departing at the parking exit barrier, click below to verify your device location. No kiosk QR scanning or code entry required!')}
                    </p>
                  </div>
                ) : (
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-dim)', marginBottom: '1rem' }}>
                    Look at the <strong>Gate Kiosk screen</strong> at your barrier. Scan the dynamic QR code with your camera or enter the challenge code manually:
                  </p>
                )}

                {/* Optional Kiosk Scanner / Nonce Section */}
                {showKioskScanner && (
                  <>
                    {/* Camera Scanner Viewport */}
                    {isScanning && (
                      <div style={{
                        position: 'relative',
                        width: '100%',
                        aspectRatio: '4 / 3',
                        maxHeight: '260px',
                        background: '#070b14',
                        borderRadius: 'var(--radius-sm)',
                        overflow: 'hidden',
                        marginBottom: '1rem',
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
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover'
                          }}
                        />
                        <canvas ref={canvasRef} style={{ display: 'none' }} />

                        {/* Scanner Target Reticle & Crosshair */}
                        <div style={{
                          position: 'absolute',
                          inset: 0,
                          pointerEvents: 'none',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}>
                          <div style={{
                            width: '170px',
                            height: '170px',
                            border: '2px dashed var(--accent-ai)',
                            borderRadius: '12px',
                            position: 'relative',
                            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}>
                            <div style={{
                              width: '100%',
                              height: '2px',
                              background: 'linear-gradient(90deg, transparent, var(--accent-ai), transparent)',
                              boxShadow: '0 0 8px var(--accent-ai)'
                            }} />
                          </div>
                          <div style={{
                            position: 'absolute',
                            bottom: '8px',
                            background: 'rgba(0, 0, 0, 0.75)',
                            color: '#fff',
                            padding: '3px 8px',
                            borderRadius: '4px',
                            fontSize: '0.72rem',
                            letterSpacing: '0.02em'
                          }}>
                            Align Kiosk QR code inside frame
                          </div>
                        </div>

                        {cameraStarting && (
                          <div style={{
                            position: 'absolute',
                            inset: 0,
                            background: 'rgba(11, 16, 27, 0.85)',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem',
                            color: 'var(--text-main)',
                            fontSize: '0.8rem'
                          }}>
                            <RefreshCw size={22} className="spin" color="var(--accent-ai)" />
                            <span>Initializing Camera Stream...</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Camera Error Message */}
                    {cameraError && (
                      <div style={{
                        background: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.3)',
                        color: '#ef4444',
                        padding: '0.65rem 0.85rem',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '0.8rem',
                        marginBottom: '1rem',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.5rem'
                      }}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                        <div style={{ flex: 1 }}>
                          <div>{cameraError}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '0.25rem' }}>
                            You can always enter the challenge code manually from the kiosk screen below.
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Challenge input & scan toggle button */}
                    <div style={{ marginBottom: '1.25rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <label style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                          Kiosk Challenge Nonce / Code
                        </label>
                        <button
                          type="button"
                          onClick={isScanning ? stopCamera : startCamera}
                          className="btn btn-secondary btn-sm"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            fontSize: '0.75rem',
                            padding: '0.3rem 0.65rem',
                            color: isScanning ? '#ef4444' : 'var(--accent-ai)',
                            borderColor: isScanning ? 'rgba(239, 68, 68, 0.4)' : 'rgba(14, 165, 233, 0.4)'
                          }}
                        >
                          {isScanning ? <CameraOff size={13} /> : <Camera size={13} />}
                          <span>{isScanning ? 'Close Camera' : 'Scan Gate QR'}</span>
                        </button>
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <input
                          type="text"
                          placeholder="Enter or paste challenge code from kiosk screen"
                          value={challengeInput}
                          onChange={(e) => setChallengeInput(e.target.value)}
                          style={{ fontFamily: 'monospace', fontSize: '0.92rem', flex: 1 }}
                          autoFocus={!isScanning}
                        />
                        <button
                          type="button"
                          onClick={isScanning ? stopCamera : startCamera}
                          className="btn btn-secondary"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            fontSize: '0.8rem',
                            padding: '0.6rem 0.85rem',
                            whiteSpace: 'nowrap',
                            color: isScanning ? '#ef4444' : 'var(--accent-ai)',
                            borderColor: isScanning ? 'rgba(239, 68, 68, 0.4)' : 'rgba(14, 165, 233, 0.4)'
                          }}
                          title={isScanning ? 'Stop camera scanner' : 'Open camera to scan kiosk QR'}
                        >
                          {isScanning ? <CameraOff size={14} /> : <ScanLine size={14} />}
                          <span>{isScanning ? 'Stop' : 'Scan QR'}</span>
                        </button>
                      </div>

                      {/* Scanned gate terminal indicator */}
                      {scannedGateInfo && (
                        <div style={{
                          background: 'rgba(34, 197, 94, 0.12)',
                          border: '1px solid rgba(34, 197, 94, 0.35)',
                          color: '#22c55e',
                          padding: '0.45rem 0.75rem',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          marginTop: '0.5rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.45rem'
                        }}>
                          <CheckCircle size={14} />
                          <span>
                            Scanned: <strong>{scannedGateInfo.gateId}</strong> ({scannedGateInfo.type?.toUpperCase()} BARRIER)
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                )}

                {/* Toggle option for Gate Kiosk QR scanning */}
                <div style={{ marginBottom: '1rem', textAlign: 'center' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowKioskScanner(!showKioskScanner);
                      if (isScanning) stopCamera();
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-dim)',
                      fontSize: '0.75rem',
                      cursor: 'pointer',
                      textDecoration: 'underline'
                    }}
                  >
                    {showKioskScanner
                      ? `← Back to direct GPS ${gpsActionType} (no QR required)`
                      : 'At a physical Gate Kiosk screen? Scan Kiosk QR instead'}
                  </button>
                </div>

                {gpsStatusText && (
                  <div style={{ background: 'rgba(14, 165, 233, 0.1)', border: '1px solid rgba(14, 165, 233, 0.3)', color: 'var(--accent-ai)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.82rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <RefreshCw size={14} className="spin" />
                    <span>{gpsStatusText}</span>
                  </div>
                )}

                {gpsError && (
                  <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.82rem', marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', marginBottom: gpsErrorDetails ? '0.5rem' : 0 }}>
                      <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <span style={{ fontWeight: 600 }}>{gpsError}</span>
                    </div>

                    {/* Diagnostic GPS Telemetry Information */}
                    {gpsErrorDetails && (
                      <div style={{
                        background: 'rgba(0, 0, 0, 0.3)',
                        borderRadius: '4px',
                        padding: '0.5rem 0.65rem',
                        fontSize: '0.75rem',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                        gap: '0.4rem',
                        color: 'var(--text-main)',
                        marginTop: '0.35rem',
                        borderLeft: '2px solid #ef4444'
                      }}>
                        {gpsErrorDetails.accuracyMeters !== undefined && (
                          <div>
                            <span style={{ color: 'var(--text-dim)', display: 'block' }}>Measured Accuracy:</span>
                            <strong>±{gpsErrorDetails.accuracyMeters}m</strong>
                          </div>
                        )}
                        {gpsErrorDetails.requiredAccuracyMeters !== undefined && (
                          <div>
                            <span style={{ color: 'var(--text-dim)', display: 'block' }}>Required Accuracy:</span>
                            <strong>±{gpsErrorDetails.requiredAccuracyMeters}m</strong>
                          </div>
                        )}
                        {gpsErrorDetails.distanceMeters !== undefined && (
                          <div>
                            <span style={{ color: 'var(--text-dim)', display: 'block' }}>Distance to Gate:</span>
                            <strong>{gpsErrorDetails.distanceMeters}m</strong>
                          </div>
                        )}
                        {gpsErrorDetails.allowedRadiusMeters !== undefined && (
                          <div>
                            <span style={{ color: 'var(--text-dim)', display: 'block' }}>Geofence Radius:</span>
                            <strong>{gpsErrorDetails.allowedRadiusMeters}m</strong>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                  <button
                    type="button"
                    onClick={handleCloseGpsModal}
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAuthorizeWithGps}
                    disabled={gpsLoading || (showKioskScanner && !challengeInput.trim())}
                    className={`btn ${gpsActionType === 'entry' ? 'btn-success' : 'btn-danger'}`}
                    style={{ flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                  >
                    <MapPin size={16} />
                    <span>
                      {gpsLoading
                        ? (isDemoGpsMode ? 'Simulating GPS...' : 'Verifying GPS...')
                        : !showKioskScanner
                          ? (isDemoGpsMode
                            ? (gpsActionType === 'entry' ? 'Simulate Arrival & Open Entrance' : 'Simulate Departure & Open Exit')
                            : (gpsActionType === 'entry' ? 'Verify My GPS & Open Barrier' : 'Verify My GPS & Open Exit'))
                          : 'Authorize & Open Barrier'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* EXIT & PAYMENT SETTLEMENT MODAL */}
      {exitModalBooking && exitCalculation && (
        <ExitPaymentModal
          booking={exitModalBooking}
          calculation={exitCalculation}
          loading={exitLoading}
          authToken={authToken}
          afterPaymentLabel={pendingGpsExitBooking ? 'Proceed to GPS Smart Exit' : 'Generate Digital Exit Receipt'}
          onConfirmSettlement={handleConfirmExitSettlement}
          onCashRequested={() => {
            if (onRefresh) onRefresh();
          }}
          onRefreshPreview={handleRefreshExitPreview}
          onClose={() => {
            setExitModalBooking(null);
            setExitCalculation(null);
            setPendingGpsExitBooking(null);
          }}
        />
      )}

      {/* DIGITAL RECEIPT MODAL */}
      {viewingReceipt && (
        <DigitalReceiptModal
          receipt={viewingReceipt}
          onClose={() => setViewingReceipt(null)}
        />
      )}
    </div>
  );
}
