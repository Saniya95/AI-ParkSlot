import React, { useRef } from 'react';
import { 
  X, 
  Printer, 
  CheckCircle2, 
  Clock, 
  Car, 
  MapPin, 
  CreditCard, 
  ShieldCheck, 
  Copy, 
  Download,
  AlertCircle
} from 'lucide-react';

export default function DigitalReceiptModal({ receipt, onClose }) {
  const receiptCardRef = useRef(null);

  if (!receipt) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleCopyCode = (text) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      alert('Receipt number copied to clipboard!');
    }
  };

  const formatDateTime = (dateStr) => {
    if (!dateStr) return 'N/A';
    const d = new Date(dateStr);
    return d.toLocaleString([], {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const isCleared = receipt.exitCleared || receipt.status === 'used';

  return (
    <div 
      className="receipt-modal-overlay"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0, 0, 0, 0.82)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2000,
        padding: '1rem',
        overflowY: 'auto'
      }}
    >
      <div 
        ref={receiptCardRef}
        className="receipt-printable-card"
        style={{
          maxWidth: '520px',
          width: '100%',
          background: '#0d131f',
          border: '1px solid rgba(14, 165, 233, 0.35)',
          borderRadius: '16px',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.7)',
          overflow: 'hidden',
          position: 'relative',
          margin: 'auto',
          color: '#f8fafc'
        }}
      >
        {/* Receipt Header Banner */}
        <div style={{
          background: 'linear-gradient(135deg, #0369a1, #0284c7)',
          padding: '1.25rem 1.5rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          color: '#ffffff'
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
              <ShieldCheck size={22} color="#ffffff" />
              <span style={{ fontSize: '1.2rem', fontWeight: 800, letterSpacing: '-0.01em' }}>
                AI Park<span style={{ color: '#bae6fd' }}>Slot</span> Receipt
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#e0f2fe' }}>
              Official Digital Exit Pass & Parking Invoice
            </p>
          </div>

          <button
            onClick={onClose}
            className="no-print"
            style={{
              background: 'rgba(255, 255, 255, 0.15)',
              border: 'none',
              color: '#ffffff',
              borderRadius: '8px',
              padding: '0.35rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Receipt Body */}
        <div style={{ padding: '1.5rem' }}>
          
          {/* Status Badge & Receipt Number */}
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center', 
            marginBottom: '1.25rem',
            paddingBottom: '0.85rem',
            borderBottom: '1px dashed rgba(255, 255, 255, 0.15)'
          }}>
            <div>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Receipt No.
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.98rem', color: '#38bdf8' }}>
                  {receipt.receiptNumber}
                </span>
                <button
                  onClick={() => handleCopyCode(receipt.receiptNumber)}
                  className="no-print"
                  style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '0.1rem' }}
                  title="Copy receipt number"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>

            <div style={{
              background: isCleared ? 'rgba(100, 116, 139, 0.25)' : 'rgba(16, 185, 129, 0.15)',
              border: `1px solid ${isCleared ? '#64748b' : '#10b981'}`,
              color: isCleared ? '#94a3b8' : '#10b981',
              padding: '0.3rem 0.65rem',
              borderRadius: '999px',
              fontSize: '0.74rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem'
            }}>
              <CheckCircle2 size={13} />
              <span>{isCleared ? 'EXIT CLEARED' : 'PAID & VERIFIED'}</span>
            </div>
          </div>

          {/* Vehicle & Venue Details Grid */}
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(2, 1fr)', 
            gap: '1rem', 
            background: 'rgba(255, 255, 255, 0.03)', 
            padding: '1rem', 
            borderRadius: '10px',
            marginBottom: '1.25rem',
            border: '1px solid rgba(255, 255, 255, 0.06)'
          }}>
            <div>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>Customer / Driver</span>
              <span style={{ fontSize: '0.92rem', fontWeight: 700, color: '#f8fafc', display: 'block' }}>
                {receipt.userName || 'Driver'}
              </span>
            </div>

            <div>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>Booking ID</span>
              <span style={{ fontSize: '0.92rem', fontWeight: 700, fontFamily: 'monospace', color: '#38bdf8', display: 'block' }}>
                {receipt.bookingCode}
              </span>
            </div>

            <div>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>Vehicle Plate</span>
              <span style={{ fontSize: '1rem', fontWeight: 800, color: '#f8fafc', letterSpacing: '0.02em' }}>
                {receipt.vehicleNumber}
              </span>
              <span style={{ fontSize: '0.72rem', color: '#38bdf8', textTransform: 'capitalize', display: 'block' }}>
                {receipt.vehicleType}
              </span>
            </div>

            <div>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>Allocated Slot</span>
              <span style={{ fontSize: '1rem', fontWeight: 800, color: '#f8fafc' }}>
                Slot {receipt.slotNumber}
              </span>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>
                Generated: {formatDateTime(receipt.createdAt)}
              </span>
            </div>

            <div style={{ gridColumn: 'span 2' }}>
              <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>Venue Location</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginTop: '0.1rem' }}>
                <MapPin size={14} color="#38bdf8" />
                <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#f8fafc' }}>
                  {receipt.venueName}
                </span>
              </div>
            </div>
          </div>

          {/* Timing Breakdown */}
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            padding: '0.85rem 1rem', 
            borderRadius: '10px', 
            marginBottom: '1.25rem',
            border: '1px solid rgba(255, 255, 255, 0.05)',
            fontSize: '0.82rem'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
              <span style={{ color: '#94a3b8' }}>Check-In Time:</span>
              <span style={{ fontWeight: 600, color: '#e2e8f0' }}>{formatDateTime(receipt.checkInTime)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
              <span style={{ color: '#94a3b8' }}>Check-Out Time:</span>
              <span style={{ fontWeight: 600, color: receipt.checkOutTime ? '#e2e8f0' : '#f59e0b' }}>
                {receipt.checkOutTime ? formatDateTime(receipt.checkOutTime) : 'Awaiting Physical Departure'}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
              <span style={{ color: '#94a3b8' }}>Reserved Duration:</span>
              <span style={{ fontWeight: 600, color: '#e2e8f0' }}>{receipt.reservedHours} hrs</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
              <span style={{ color: '#94a3b8' }}>Actual Duration Occupied:</span>
              <span style={{ fontWeight: 600, color: '#38bdf8' }}>{receipt.actualHours} hrs</span>
            </div>
            {receipt.gracePeriodMinutes > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#94a3b8' }}>Grace Period Included:</span>
                <span style={{ fontWeight: 600, color: '#10b981' }}>{receipt.gracePeriodMinutes} mins</span>
              </div>
            )}
          </div>

          {/* Financial Breakdown Table */}
          <div style={{ 
            borderTop: '1px solid rgba(255, 255, 255, 0.1)', 
            paddingTop: '0.85rem',
            marginBottom: '1.25rem',
            fontSize: '0.84rem'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
              <span style={{ color: '#94a3b8' }}>Base Parking Charges:</span>
              <span style={{ color: '#e2e8f0' }}>₹{receipt.baseAmount || receipt.advancePaid || 0}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
              <span style={{ color: '#94a3b8' }}>
                Overtime Fee ({receipt.ratePerHour ? `₹${receipt.ratePerHour}/hr` : 'Tariff'}):
              </span>
              <span style={{ color: receipt.overtimeFee > 0 ? '#f43f5e' : '#10b981', fontWeight: 600 }}>
                {receipt.overtimeFee > 0 ? `+ ₹${receipt.overtimeFee}` : '₹0 (None)'}
              </span>
            </div>

            <div style={{ 
              display: 'flex', 
              justifyContent: 'space-between', 
              marginTop: '0.6rem',
              paddingTop: '0.6rem',
              borderTop: '1px dashed rgba(255, 255, 255, 0.15)',
              fontSize: '1.05rem',
              fontWeight: 800
            }}>
              <span style={{ color: '#f8fafc' }}>Total Paid:</span>
              <span style={{ color: '#38bdf8' }}>₹{receipt.totalPaid}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.45rem', fontSize: '0.72rem', color: '#94a3b8', flexWrap: 'wrap', gap: '0.35rem' }}>
              <span>Method: <strong style={{ color: '#e2e8f0' }}>{(receipt.paymentMethod || 'RAZORPAY').toUpperCase()}</strong> ({(receipt.paymentStatus || 'PAID').toUpperCase()})</span>
              <span>Ref: <strong style={{ fontFamily: 'monospace', color: '#38bdf8' }}>{receipt.transactionRef}</strong></span>
            </div>
          </div>

          {/* Scannable Exit Verification QR Code */}
          <div style={{
            background: 'rgba(15, 23, 42, 0.9)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            borderRadius: '12px',
            padding: '1rem',
            textAlign: 'center',
            marginBottom: '1rem'
          }}>
            <span style={{ fontSize: '0.76rem', color: '#38bdf8', fontWeight: 700, display: 'block', marginBottom: '0.5rem', letterSpacing: '0.04em' }}>
              BARRIER CLEARANCE QR PASS
            </span>

            {receipt.qrImage ? (
              <div style={{ display: 'inline-block', padding: '8px', background: '#ffffff', borderRadius: '10px' }}>
                <img 
                  src={receipt.qrImage} 
                  alt="Receipt Verification QR" 
                  style={{ width: '150px', height: '150px', display: 'block' }} 
                />
              </div>
            ) : (
              <div style={{ padding: '2rem', color: '#94a3b8', fontSize: '0.8rem' }}>
                QR Code Generated
              </div>
            )}

            <p style={{ margin: '0.6rem 0 0', fontSize: '0.74rem', color: '#94a3b8' }}>
              Present this QR to the gate guard or barrier scanner to approve physical exit.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="no-print" style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button
              onClick={handlePrint}
              className="btn btn-secondary"
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                padding: '0.65rem'
              }}
            >
              <Printer size={16} />
              <span>Print / Save PDF</span>
            </button>

            <button
              onClick={onClose}
              className="btn btn-primary"
              style={{
                flex: 1,
                padding: '0.65rem'
              }}
            >
              Done
            </button>
          </div>

        </div>
      </div>

      {/* Embedded Print CSS to ensure only the receipt prints cleanly */}
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          .receipt-modal-overlay,
          .receipt-modal-overlay * {
            visibility: visible !important;
          }
          .receipt-modal-overlay {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            height: auto !important;
            background: none !important;
            backdrop-filter: none !important;
            padding: 0 !important;
          }
          .receipt-printable-card {
            box-shadow: none !important;
            border: 1px solid #000000 !important;
            color: #000000 !important;
            background: #ffffff !important;
            margin: 0 auto !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>
    </div>
  );
}
