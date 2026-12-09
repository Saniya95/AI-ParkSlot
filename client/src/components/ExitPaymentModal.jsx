import React, { useState, useEffect } from 'react';
import { 
  X, 
  Clock, 
  CreditCard, 
  AlertTriangle, 
  CheckCircle, 
  ArrowRight,
  ShieldCheck,
  ShieldAlert,
  Banknote,
  RefreshCw
} from 'lucide-react';

export default function ExitPaymentModal({ 
  booking, 
  calculation, 
  onConfirmSettlement,
  onCashRequested,
  onRefreshPreview,
  afterPaymentLabel,
  onClose, 
  loading,
  authToken 
}) {
  const [selectedMethod, setSelectedMethod] = useState(
    calculation?.gatewayConfigured ? 'RAZORPAY' : 'CASH'
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [isCashPending, setIsCashPending] = useState(
    Boolean(calculation?.cashPending || (booking?.paymentMethod === 'CASH' && booking?.paymentStatus === 'pending'))
  );

  useEffect(() => {
    setIsCashPending(
      Boolean(calculation?.cashPending || (booking?.paymentMethod === 'CASH' && booking?.paymentStatus === 'pending'))
    );
  }, [calculation?.cashPending, booking?.paymentMethod, booking?.paymentStatus]);

  if (!booking || !calculation) return null;

  const isOvertime = calculation.overtimeFee > 0;
  const baseAmount = calculation.baseAmount ?? (Number(booking.totalAmount) || 0);
  const alreadyPaid = calculation.alreadyPaid ?? calculation.prepaidAmount ?? 0;
  const amountDue = calculation.amountDue ?? calculation.pendingAmount ?? Math.max(0, calculation.finalAmount - alreadyPaid);
  const isGatewayReady = calculation.gatewayConfigured;

  // Real payment gateway flow (Razorpay Test Mode)
  const handleInitiateRazorpayPayment = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    setInfoMessage('');

    try {
      // 1. Create gateway order on backend (amount calculated server-side)
      const orderRes = await fetch(`/api/bookings/${booking._id}/create-payment-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ bookingId: booking._id })
      });

      const orderData = await orderRes.json();
      if (orderData.noPaymentNeeded) {
        await onConfirmSettlement({ bookingId: booking._id });
        return;
      }
      if (!orderData.success || !orderData.order) {
        throw new Error(orderData.message || 'Failed to create payment order on gateway.');
      }

      const { order } = orderData;

      // 2. Load Razorpay script if needed
      const loadRazorpayScript = () => {
        return new Promise((resolve) => {
          if (window.Razorpay) return resolve(true);
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.onload = () => resolve(true);
          script.onerror = () => resolve(false);
          document.body.appendChild(script);
        });
      };

      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay payment SDK. Please check your internet connection or use Cash payment.');
      }

      // 3. Open Razorpay Checkout modal
      const options = {
        key: order.keyId || calculation.razorpayKeyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: order.amountInPaise,
        currency: order.currency || 'INR',
        name: 'AI ParkSlot',
        description: `Parking Exit Settlement • ${booking.bookingCode} (Slot ${booking.slotNumber})`,
        order_id: order.orderId,
        prefill: {
          name: booking.userName || '',
          contact: booking.userPhone || ''
        },
        theme: {
          color: '#0284c7'
        },
        handler: async function (response) {
          // 4. Send gateway payment credentials to backend for cryptographic HMAC verification
          try {
            await onConfirmSettlement({
              bookingId: booking._id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
          } catch (settleErr) {
            setErrorMessage(settleErr.message || 'Payment verification failed on server. You can retry.');
            setIsProcessing(false);
          }
        },
        modal: {
          ondismiss: function () {
            setIsProcessing(false);
            setInfoMessage('Online checkout was cancelled. No payment was charged — you can retry or select Cash.');
          }
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', async function (failResp) {
        const desc = failResp?.error?.description || 'Online payment failed or was declined.';
        try {
          await fetch(`/api/bookings/${booking._id}/payment-failed`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
            },
            body: JSON.stringify({
              bookingId: booking._id,
              reason: desc
            })
          });
        } catch {
          // Non-fatal logging error
        }
        setErrorMessage(`${desc} Exit remains blocked — please retry payment or choose Cash.`);
        setIsProcessing(false);
      });

      rzp.open();
    } catch (err) {
      setErrorMessage(err.message || 'Error initializing payment gateway.');
      setIsProcessing(false);
    }
  };

  // Offline Cash request flow (PENDING until Admin/Attendant confirms)
  const handleSelectCashPayment = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    setInfoMessage('');

    try {
      const res = await fetch(`/api/bookings/${booking._id}/request-cash-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ bookingId: booking._id })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to record cash payment request.');
      }

      setIsCashPending(true);
      setInfoMessage('Cash payment marked PENDING. Please pay at the exit booth so an Admin/Attendant can confirm receipt.');
      if (onCashRequested) onCashRequested(data);
    } catch (err) {
      setErrorMessage(err.message || 'Error requesting cash payment.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Check if cash has been confirmed by Admin or payment is already settled
  const handleCheckCashStatus = async () => {
    if (!onRefreshPreview) return;
    setIsProcessing(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await onRefreshPreview(booking);
    } catch (err) {
      setErrorMessage(err.message || 'Unable to verify updated payment status.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Already paid / zero balance due -> proceed directly
  const handleConfirmZeroDueExit = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    try {
      await onConfirmSettlement({
        bookingId: booking._id
      });
    } catch (err) {
      setErrorMessage(err.message || 'Failed to proceed with exit.');
      setIsProcessing(false);
    }
  };

  const formatTime = (dateObj) => {
    if (!dateObj) return 'N/A';
    return new Date(dateObj).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0, 0, 0, 0.78)',
      backdropFilter: 'blur(5px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1500,
      padding: '1rem',
      overflowY: 'auto'
    }}>
      <div className="card" style={{
        maxWidth: '500px',
        width: '100%',
        background: 'var(--bg-card)',
        border: amountDue > 0 ? '1px solid rgba(245, 158, 11, 0.45)' : '1px solid rgba(16, 185, 129, 0.4)',
        boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
        borderRadius: 'var(--radius-md)',
        padding: '1.5rem',
        margin: 'auto'
      }}>
        {/* Header */}
        <div style={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center', 
          marginBottom: '1.15rem',
          borderBottom: '1px solid var(--border-subtle)',
          paddingBottom: '0.75rem'
        }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
              Exit Billing & Payment Settlement
            </h3>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)', fontFamily: 'monospace' }}>
              {booking.bookingCode} • Slot {booking.slotNumber} • {booking.vehicleNumber}
            </span>
          </div>

          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: '0.25rem' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Occupied Duration & Booking Details Summary */}
        <div style={{
          background: 'var(--bg-secondary)',
          borderRadius: 'var(--radius-sm)',
          padding: '0.95rem 1rem',
          marginBottom: '1.1rem',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Booking ID:</span>
            <span style={{ fontSize: '0.85rem', fontWeight: 700, fontFamily: 'monospace', color: 'var(--accent-ai)' }}>
              {booking.bookingCode}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Vehicle Plate:</span>
            <span style={{ fontSize: '0.85rem', fontWeight: 700, fontFamily: 'monospace', color: 'var(--text-main)' }}>
              {booking.vehicleNumber}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Check-In → Current:</span>
            <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {formatTime(calculation.checkInTime)} → {formatTime(calculation.previewTime || new Date())}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Reserved Duration:</span>
            <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {calculation.estimatedHours} hrs ({calculation.prepaidMinutes} mins)
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Total Parking Duration:</span>
            <span style={{ fontSize: '0.86rem', fontWeight: 700, color: isOvertime ? '#f43f5e' : '#10b981' }}>
              {calculation.durationHours} hrs ({calculation.durationMinutes} mins)
            </span>
          </div>

          {calculation.gracePeriodMinutes > 0 && (
            <div style={{ 
              fontSize: '0.73rem', 
              color: 'var(--text-dim)', 
              borderTop: '1px dashed var(--border-subtle)', 
              paddingTop: '0.45rem',
              marginTop: '0.5rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}>
              <CheckCircle size={12} color="#10b981" />
              <span>Includes {calculation.gracePeriodMinutes} mins free grace threshold before overtime applies.</span>
            </div>
          )}
        </div>

        {/* Bill Breakdown */}
        <div style={{
          background: amountDue > 0 ? 'rgba(245, 158, 11, 0.08)' : 'rgba(16, 185, 129, 0.08)',
          border: amountDue > 0 ? '1px solid rgba(245, 158, 11, 0.25)' : '1px solid rgba(16, 185, 129, 0.25)',
          borderRadius: 'var(--radius-sm)',
          padding: '0.95rem 1rem',
          marginBottom: '1.1rem'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--text-dim)' }}>Base Parking Charges ({calculation.estimatedHours}h @ ₹{calculation.ratePerHour}/hr):</span>
            <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>₹{baseAmount}</span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--text-dim)' }}>
              Overtime Charges {isOvertime ? `(${calculation.overtimeHours} hr extra @ ₹${calculation.ratePerHour}/hr)` : ''}:
            </span>
            <span style={{ fontWeight: 700, color: isOvertime ? '#f43f5e' : '#10b981' }}>
              {isOvertime ? `+ ₹${calculation.overtimeFee}` : '₹0 (None)'}
            </span>
          </div>

          {alreadyPaid > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem', fontSize: '0.85rem' }}>
              <span style={{ color: 'var(--text-dim)' }}>Already Paid:</span>
              <span style={{ color: '#10b981', fontWeight: 600 }}>- ₹{alreadyPaid}</span>
            </div>
          )}

          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            borderTop: '1px dashed var(--border-subtle)', 
            paddingTop: '0.5rem', 
            marginTop: '0.35rem',
            fontSize: '1.08rem', 
            fontWeight: 800 
          }}>
            <span style={{ color: 'var(--text-main)' }}>Total Payable Amount:</span>
            <span style={{ color: amountDue > 0 ? '#f59e0b' : '#10b981' }}>₹{amountDue}</span>
          </div>
        </div>

        {/* Error / Info Alerts */}
        {errorMessage && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid #ef4444',
            color: '#fca5a5',
            padding: '0.65rem 0.75rem',
            borderRadius: '8px',
            fontSize: '0.8rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.45rem'
          }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px', color: '#ef4444' }} />
            <span>{errorMessage}</span>
          </div>
        )}

        {infoMessage && (
          <div style={{
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            color: '#fcd34d',
            padding: '0.65rem 0.75rem',
            borderRadius: '8px',
            fontSize: '0.8rem',
            marginBottom: '1rem'
          }}>
            {infoMessage}
          </div>
        )}

        {/* Payment Methods Selection when amountDue > 0 */}
        {amountDue > 0 ? (
          isCashPending ? (
            <div style={{
              background: 'rgba(245, 158, 11, 0.1)',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              borderRadius: '10px',
              padding: '1rem',
              marginBottom: '0.5rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#f59e0b', fontWeight: 800, fontSize: '0.92rem', marginBottom: '0.4rem' }}>
                <Clock size={17} />
                <span>Cash Payment Pending Staff Confirmation</span>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: '0 0 0.85rem 0', lineHeight: 1.45 }}>
                Please pay <strong>₹{amountDue}</strong> in cash to the parking Admin or Gate Attendant and quote Booking ID <strong style={{ color: 'var(--text-main)' }}>{booking.bookingCode}</strong>. Exit barrier clearance unlocks once they confirm cash receipt.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                <button
                  type="button"
                  onClick={handleCheckCashStatus}
                  disabled={isProcessing || loading}
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '0.7rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem' }}
                >
                  <RefreshCw size={15} className={isProcessing ? 'spin' : ''} />
                  <span>{isProcessing ? 'Checking Confirmation...' : 'Check Cash Confirmation Status'}</span>
                </button>

                {isGatewayReady && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCashPending(false);
                      setSelectedMethod('RAZORPAY');
                      setInfoMessage('');
                    }}
                    className="btn btn-secondary btn-sm"
                    style={{ width: '100%', padding: '0.55rem', fontSize: '0.78rem' }}
                  >
                    Switch to Online Payment (Razorpay) Instead
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                Select Payment Method
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', marginBottom: '1rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMethod('RAZORPAY');
                    setErrorMessage('');
                  }}
                  style={{
                    padding: '0.75rem 0.65rem',
                    borderRadius: '8px',
                    border: selectedMethod === 'RAZORPAY' ? '2px solid var(--accent-ai)' : '1px solid var(--border-subtle)',
                    background: selectedMethod === 'RAZORPAY' ? 'rgba(14, 165, 233, 0.14)' : 'var(--bg-secondary)',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.25rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, fontSize: '0.82rem', color: selectedMethod === 'RAZORPAY' ? 'var(--accent-ai)' : 'var(--text-main)' }}>
                    <CreditCard size={15} />
                    <span>Online (Razorpay)</span>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                    {isGatewayReady ? 'Test Mode • Instant verification' : 'Gateway not configured'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedMethod('CASH');
                    setErrorMessage('');
                  }}
                  style={{
                    padding: '0.75rem 0.65rem',
                    borderRadius: '8px',
                    border: selectedMethod === 'CASH' ? '2px solid #f59e0b' : '1px solid var(--border-subtle)',
                    background: selectedMethod === 'CASH' ? 'rgba(245, 158, 11, 0.14)' : 'var(--bg-secondary)',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.25rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, fontSize: '0.82rem', color: selectedMethod === 'CASH' ? '#f59e0b' : 'var(--text-main)' }}>
                    <Banknote size={15} />
                    <span>Cash / Offline</span>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                    Requires Admin confirmation
                  </span>
                </button>
              </div>

              {selectedMethod === 'RAZORPAY' ? (
                isGatewayReady ? (
                  <div>
                    <div style={{
                      background: 'rgba(14, 165, 233, 0.08)',
                      border: '1px solid rgba(14, 165, 233, 0.25)',
                      borderRadius: '8px',
                      padding: '0.65rem 0.75rem',
                      fontSize: '0.75rem',
                      color: 'var(--text-dim)',
                      marginBottom: '0.9rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.45rem'
                    }}>
                      <ShieldCheck size={16} color="var(--accent-ai)" />
                      <span>Razorpay Test Mode • Server verifies cryptographic signature before exit.</span>
                    </div>

                    <button
                      type="button"
                      onClick={handleInitiateRazorpayPayment}
                      disabled={loading || isProcessing}
                      className="btn btn-primary"
                      style={{
                        width: '100%',
                        padding: '0.75rem',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.5rem'
                      }}
                    >
                      <CreditCard size={16} />
                      <span>{isProcessing ? 'Connecting to Razorpay...' : `Pay ₹${amountDue} via Razorpay`}</span>
                    </button>
                  </div>
                ) : (
                  <div style={{
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.35)',
                    borderRadius: '8px',
                    padding: '0.85rem',
                    fontSize: '0.78rem',
                    color: '#f59e0b'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                      <ShieldAlert size={16} />
                      <span>Online Payment Gateway Unavailable</span>
                    </div>
                    <p style={{ margin: 0, color: 'var(--text-dim)', fontSize: '0.74rem' }}>
                      Razorpay Test keys are not configured on this server. Switch to <strong>Cash / Offline</strong> above to pay at the booth.
                    </p>
                  </div>
                )
              ) : (
                <div>
                  <div style={{
                    background: 'rgba(245, 158, 11, 0.08)',
                    border: '1px solid rgba(245, 158, 11, 0.25)',
                    borderRadius: '8px',
                    padding: '0.65rem 0.75rem',
                    fontSize: '0.75rem',
                    color: 'var(--text-dim)',
                    marginBottom: '0.9rem'
                  }}>
                    Cash payments stay <strong>PENDING</strong> until confirmed by an authorized Admin or Attendant in the Admin Panel.
                  </div>

                  <button
                    type="button"
                    onClick={handleSelectCashPayment}
                    disabled={loading || isProcessing}
                    className="btn btn-warning"
                    style={{
                      width: '100%',
                      padding: '0.75rem',
                      fontWeight: 700,
                      background: 'linear-gradient(135deg, #d97706, #f59e0b)',
                      color: '#ffffff',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    <Banknote size={16} />
                    <span>{isProcessing ? 'Recording Request...' : `Confirm Offline Cash (₹${amountDue})`}</span>
                  </button>
                </div>
              )}
            </div>
          )
        ) : (
          <button
            onClick={handleConfirmZeroDueExit}
            disabled={loading || isProcessing}
            className="btn btn-primary"
            style={{
              width: '100%',
              padding: '0.75rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem'
            }}
          >
            <CheckCircle size={16} />
            <span>{isProcessing ? 'Processing...' : (afterPaymentLabel || 'Generate Digital Exit Receipt')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
