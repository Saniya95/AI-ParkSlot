import React, { useState } from 'react';
import { 
  X, 
  Clock, 
  CreditCard, 
  AlertTriangle, 
  CheckCircle, 
  ArrowRight,
  ShieldCheck,
  ShieldAlert,
  Lock
} from 'lucide-react';

export default function ExitPaymentModal({ 
  booking, 
  calculation, 
  onConfirmSettlement, 
  onClose, 
  loading,
  authToken 
}) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (!booking || !calculation) return null;

  const isOvertime = calculation.overtimeFee > 0;
  const pendingAmount = calculation.overtimeFee;
  const isGatewayReady = calculation.gatewayConfigured;

  // Real payment gateway flow (Razorpay)
  const handleInitiateRazorpayPayment = async () => {
    setIsProcessing(true);
    setErrorMessage('');

    try {
      // 1. Create gateway order on backend
      const orderRes = await fetch(`/api/bookings/${booking._id}/create-payment-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ bookingId: booking._id })
      });

      const orderData = await orderRes.json();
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
        throw new Error('Could not load Razorpay payment SDK. Please check your internet connection.');
      }

      // 3. Open Razorpay Checkout modal
      const options = {
        key: order.keyId || calculation.razorpayKeyId,
        amount: order.amountInPaise,
        currency: order.currency || 'INR',
        name: 'AI ParkSlot',
        description: `Overtime Settlement • Slot ${booking.slotNumber}`,
        order_id: order.orderId,
        prefill: {
          name: booking.userName || '',
          contact: booking.userPhone || ''
        },
        theme: {
          color: '#0284c7'
        },
        handler: async function (response) {
          // 4. Send genuine gateway payment credentials to backend for cryptographic HMAC verification
          try {
            await onConfirmSettlement({
              bookingId: booking._id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
          } catch (settleErr) {
            setErrorMessage(settleErr.message || 'Payment verification failed on server.');
            setIsProcessing(false);
          }
        },
        modal: {
          ondismiss: function () {
            setIsProcessing(false);
          }
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
    } catch (err) {
      setErrorMessage(err.message || 'Error initializing payment gateway.');
      setIsProcessing(false);
    }
  };

  // For zero overtime (already prepaid), no gateway order is needed
  const handlePrepaidReceiptGeneration = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    try {
      await onConfirmSettlement({
        bookingId: booking._id
      });
    } catch (err) {
      setErrorMessage(err.message || 'Failed to generate exit pass.');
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
        maxWidth: '480px',
        width: '100%',
        background: 'var(--bg-card)',
        border: isOvertime ? '1px solid rgba(244, 63, 94, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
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
          marginBottom: '1.25rem',
          borderBottom: '1px solid var(--border-subtle)',
          paddingBottom: '0.75rem'
        }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
              Exit Parking & Charges Preview
            </h3>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
              Slot {booking.slotNumber} • {booking.vehicleNumber}
            </span>
          </div>

          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: '0.25rem' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Occupied Duration Summary */}
        <div style={{
          background: 'var(--bg-secondary)',
          borderRadius: 'var(--radius-sm)',
          padding: '1rem',
          marginBottom: '1.25rem',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Check-In Time:</span>
            <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {formatTime(calculation.checkInTime)}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Preview / Current Time:</span>
            <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {formatTime(calculation.previewTime || new Date())}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Prepaid Reservation:</span>
            <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--accent-ai)' }}>
              {calculation.estimatedHours} hrs ({calculation.prepaidMinutes} mins)
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Total Duration Occupied:</span>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: isOvertime ? '#f43f5e' : '#10b981' }}>
              {calculation.durationHours} hrs ({calculation.durationMinutes} mins)
            </span>
          </div>

          {calculation.gracePeriodMinutes > 0 && (
            <div style={{ 
              fontSize: '0.74rem', 
              color: 'var(--text-dim)', 
              borderTop: '1px dashed var(--border-subtle)', 
              paddingTop: '0.5rem',
              marginTop: '0.5rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}>
              <CheckCircle size={12} color="#10b981" />
              <span>Includes {calculation.gracePeriodMinutes} mins free grace threshold before overtime bills.</span>
            </div>
          )}
        </div>

        {/* Bill Breakdown */}
        <div style={{
          background: isOvertime ? 'rgba(244, 63, 94, 0.08)' : 'rgba(16, 185, 129, 0.08)',
          border: isOvertime ? '1px solid rgba(244, 63, 94, 0.25)' : '1px solid rgba(16, 185, 129, 0.25)',
          borderRadius: 'var(--radius-sm)',
          padding: '1rem',
          marginBottom: '1.25rem'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--text-dim)' }}>Prepaid Advance:</span>
            <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>₹{calculation.prepaidAmount} (Paid)</span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--text-dim)' }}>
              Overtime Balance {isOvertime ? `(${calculation.overtimeHours} hr extra @ ₹${calculation.ratePerHour}/hr)` : ''}:
            </span>
            <span style={{ fontWeight: 700, color: isOvertime ? '#f43f5e' : '#10b981' }}>
              {isOvertime ? `+ ₹${calculation.overtimeFee}` : '₹0 (None)'}
            </span>
          </div>

          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            borderTop: '1px dashed var(--border-subtle)', 
            paddingTop: '0.5rem', 
            fontSize: '1.05rem', 
            fontWeight: 800 
          }}>
            <span style={{ color: 'var(--text-main)' }}>Total Charges:</span>
            <span style={{ color: 'var(--accent-ai)' }}>₹{calculation.finalAmount}</span>
          </div>

          {isOvertime ? (
            <div style={{ 
              marginTop: '0.65rem', 
              padding: '0.5rem', 
              background: 'rgba(244, 63, 94, 0.15)', 
              borderRadius: '6px', 
              fontSize: '0.78rem', 
              color: '#f43f5e',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem'
            }}>
              <AlertTriangle size={15} />
              <span>Outstanding balance of <strong>₹{pendingAmount}</strong> must be verified before exit.</span>
            </div>
          ) : (
            <div style={{ 
              marginTop: '0.65rem', 
              padding: '0.5rem', 
              background: 'rgba(16, 185, 129, 0.15)', 
              borderRadius: '6px', 
              fontSize: '0.78rem', 
              color: '#10b981',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem'
            }}>
              <CheckCircle size={15} />
              <span>Fully prepaid! No extra payment due. Ready to issue Digital Receipt.</span>
            </div>
          )}
        </div>

        {/* Error message alert */}
        {errorMessage && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid #ef4444',
            color: '#ef4444',
            padding: '0.65rem',
            borderRadius: '8px',
            fontSize: '0.8rem',
            marginBottom: '1rem'
          }}>
            {errorMessage}
          </div>
        )}

        {/* Real Gateway Notice when Overtime is due */}
        {isOvertime && (
          <div style={{ marginBottom: '1.25rem' }}>
            {!isGatewayReady ? (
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
                <p style={{ margin: '0 0 0.5rem 0', color: 'var(--text-dim)', fontSize: '0.74rem' }}>
                  Razorpay payment gateway keys are not configured on this server. The outstanding overtime fee of <strong>₹{pendingAmount}</strong> cannot be paid online.
                </p>
                <div style={{ background: 'var(--bg-secondary)', padding: '0.5rem', borderRadius: '6px', color: 'var(--text-main)', fontSize: '0.74rem' }}>
                  👉 Please proceed to the exit barrier and present this booking (Ref: <strong>{booking.bookingCode}</strong>) to parking staff to settle payment and clear departure.
                </div>
              </div>
            ) : (
              <div style={{
                background: 'rgba(14, 165, 233, 0.1)',
                border: '1px solid rgba(14, 165, 233, 0.3)',
                borderRadius: '8px',
                padding: '0.75rem',
                fontSize: '0.76rem',
                color: 'var(--text-main)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <ShieldCheck size={18} color="var(--accent-ai)" />
                <span>Secured by Razorpay • Cryptographically verified gateway settlement</span>
              </div>
            )}
          </div>
        )}

        {/* Action Buttons */}
        {isOvertime ? (
          isGatewayReady ? (
            <button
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
              <span>{isProcessing ? 'Connecting to Gateway...' : `Pay ₹${pendingAmount} via Razorpay`}</span>
            </button>
          ) : (
            <button
              onClick={onClose}
              className="btn btn-secondary"
              style={{ width: '100%', padding: '0.75rem', fontWeight: 600 }}
            >
              Close & Pay At Barrier
            </button>
          )
        ) : (
          <button
            onClick={handlePrepaidReceiptGeneration}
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
            <span>{isProcessing ? 'Generating Exit Pass...' : 'Generate Digital Exit Receipt'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
