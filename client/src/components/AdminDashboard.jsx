import React, { useState, useEffect } from 'react';
import { 
  SlidersHorizontal, 
  Car, 
  Clock, 
  DollarSign, 
  Activity, 
  CheckCircle, 
  AlertCircle, 
  Layers, 
  ShieldAlert, 
  Edit3, 
  RefreshCw,
  Users,
  Plus,
  Trash2,
  MapPin,
  ToggleLeft,
  ToggleRight,
  Image as ImageIcon,
  Upload,
  X,
  Radio,
  Key,
  Copy,
  Lock,
  Unlock,
  ShieldCheck,
  FileText,
  CheckCircle2,
  Banknote
} from 'lucide-react';
import ReceiptVerifier from './ReceiptVerifier';
import DigitalReceiptModal from './DigitalReceiptModal';

export default function AdminDashboard({ venues, onRefreshAll, authToken }) {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedVenueId, setSelectedVenueId] = useState(venues[0]?._id || '');
  const [venueSlots, setVenueSlots] = useState([]);
  const [activeSlotModal, setActiveSlotModal] = useState(null);
  const [activeSlotUpcoming, setActiveSlotUpcoming] = useState([]);
  const [updatingSlot, setUpdatingSlot] = useState(false);

  // Rate editing state
  const [editingRatesVenue, setEditingRatesVenue] = useState(null);
  const [newRates, setNewRates] = useState({ car: 40, bike: 20, ev: 60, handicap: 30 });
  const [rateMessage, setRateMessage] = useState('');

  // Location management state
  const [locationList, setLocationList] = useState([]);
  const [locationModal, setLocationModal] = useState(null); // null | 'add' | venueObj
  const [locForm, setLocForm] = useState({
    name: '',
    category: 'mall',
    address: '',
    city: 'Vidisha',
    description: '',
    totalSlots: 16,
    hourlyPrice: 40,
    imageUrl: '',
    isActive: true
  });
  const [uploadMode, setUploadMode] = useState('url'); // 'url' | 'file'
  const [uploadingImage, setUploadingImage] = useState(false);
  const [locActionError, setLocActionError] = useState('');
  const [locActionSuccess, setLocActionSuccess] = useState('');

  // Fetch all venues for admin (including inactive)
  const fetchAdminVenues = async () => {
    try {
      const res = await fetch('/api/venues?all=true', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        setLocationList(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch admin venues:', err);
    }
  };

  // Fetch admin stats
  const fetchStats = async () => {
    try {
      const res = await fetch('/api/admin/stats', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        setStats(data);
      }
    } catch (err) {
      console.error('Failed to fetch admin stats:', err);
    } finally {
      setLoading(false);
    }
  };

  // Registered Users state
  const [registeredUsers, setRegisteredUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Fetch all registered users
  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/admin/users', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success && data.users) {
        setRegisteredUsers(data.users);
      }
    } catch (err) {
      console.error('Failed to fetch registered users:', err);
    } finally {
      setLoadingUsers(false);
    }
  };

  // Fetch slots for selected venue
  const fetchVenueSlots = async (venueId) => {
    if (!venueId) return;
    try {
      const res = await fetch(`/api/slots/venue/${venueId}`);
      const data = await res.json();
      if (data.success) {
        setVenueSlots(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch venue slots:', err);
    }
  };

  // Digital Receipts & Exit Verifications state
  const [receiptsSummary, setReceiptsSummary] = useState(null);
  const [loadingReceipts, setLoadingReceipts] = useState(false);
  const [viewingAdminReceipt, setViewingAdminReceipt] = useState(null);
  const [receiptFilter, setReceiptFilter] = useState('all'); // 'all' | 'valid' | 'cleared'

  const fetchReceiptsSummary = async () => {
    setLoadingReceipts(true);
    try {
      const res = await fetch('/api/receipts/admin/summary', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        setReceiptsSummary(data);
      }
    } catch (err) {
      console.error('Failed to fetch receipts summary:', err);
    } finally {
      setLoadingReceipts(false);
    }
  };

  // Pending Cash Payments state
  const [pendingCashList, setPendingCashList] = useState([]);
  const [loadingPendingCash, setLoadingPendingCash] = useState(false);
  const [confirmingCashId, setConfirmingCashId] = useState(null);
  const [cashActionMessage, setCashActionMessage] = useState('');
  const [cashActionError, setCashActionError] = useState('');

  const fetchPendingCash = async () => {
    setLoadingPendingCash(true);
    try {
      const res = await fetch('/api/admin/pending-cash', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.pendingCashBookings)) {
        setPendingCashList(data.pendingCashBookings);
      }
    } catch (err) {
      console.error('Failed to fetch pending cash bookings:', err);
    } finally {
      setLoadingPendingCash(false);
    }
  };

  const handleConfirmCashReceived = async (bookingId) => {
    setConfirmingCashId(bookingId);
    setCashActionError('');
    setCashActionMessage('');
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/confirm-cash`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to confirm cash payment.');
      }
      setCashActionMessage(data.message);
      fetchPendingCash();
      fetchStats();
      fetchReceiptsSummary();
      if (onRefreshAll) onRefreshAll();
    } catch (err) {
      setCashActionError(err.message || 'Error confirming cash payment.');
    } finally {
      setConfirmingCashId(null);
    }
  };

  useEffect(() => {
    fetchStats();
    fetchAdminVenues();
    fetchUsers();
    fetchGates();
    fetchReceiptsSummary();
    fetchPendingCash();
    if (selectedVenueId) fetchVenueSlots(selectedVenueId);
  }, [selectedVenueId, authToken]);

  // Gate & Geofences Management state
  const [gatesList, setGatesList] = useState([]);
  const [loadingGates, setLoadingGates] = useState(false);
  const [gateFilterVenueId, setGateFilterVenueId] = useState('all');
  const [gateModal, setGateModal] = useState(null); // null | 'add' | gateObj
  const [gateForm, setGateForm] = useState({
    venueId: '',
    name: '',
    type: 'entry',
    latitude: 23.2332,
    longitude: 77.4334,
    radiusMeters: 100
  });
  const [gateActionLoading, setGateActionLoading] = useState(false);
  const [gateActionError, setGateActionError] = useState('');
  const [gateActionSuccess, setGateActionSuccess] = useState('');
  const [togglingGateId, setTogglingGateId] = useState(null);
  const [resettingGateId, setResettingGateId] = useState(null);
  const [newlyGeneratedSecret, setNewlyGeneratedSecret] = useState(null); // { gateId, gateSecret, gateName, isReset } - memory only!
  const [secretCopied, setSecretCopied] = useState(false);

  // Fetch all registered gates
  const fetchGates = async () => {
    setLoadingGates(true);
    try {
      const res = await fetch('/api/admin/gates', {
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success && data.gates) {
        setGatesList(data.gates);
      }
    } catch (err) {
      console.error('Failed to fetch gates:', err);
    } finally {
      setLoadingGates(false);
    }
  };

  const openAddGate = () => {
    const defaultVenue = locationList[0]?._id || venues[0]?._id || selectedVenueId || '';
    setGateForm({
      venueId: defaultVenue,
      name: '',
      type: 'entry',
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100
    });
    setGateActionError('');
    setGateModal('add');
  };

  const openEditGate = (gate) => {
    setGateForm({
      venueId: gate.venueId?._id || gate.venueId || '',
      name: gate.name || '',
      type: gate.type || 'entry',
      latitude: gate.latitude,
      longitude: gate.longitude,
      radiusMeters: gate.radiusMeters || 100
    });
    setGateActionError('');
    setGateModal(gate);
  };

  const handleSaveGate = async (e) => {
    e.preventDefault();
    setGateActionError('');

    const name = gateForm.name.trim();
    if (!name) {
      setGateActionError('Gate name is required');
      return;
    }

    const lat = Number(gateForm.latitude);
    const lng = Number(gateForm.longitude);
    const radius = Number(gateForm.radiusMeters);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setGateActionError('Latitude must be a valid number between -90 and 90');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setGateActionError('Longitude must be a valid number between -180 and 180');
      return;
    }
    if (!Number.isFinite(radius) || radius < 10 || radius > 1000) {
      setGateActionError('Geofence radius must be between 10 and 1000 meters');
      return;
    }

    setGateActionLoading(true);

    try {
      const isEditing = gateModal && gateModal !== 'add';
      const url = isEditing ? `/api/admin/gates/${gateModal._id}` : '/api/admin/gates';
      const method = isEditing ? 'PUT' : 'POST';
      const body = isEditing
        ? { name, type: gateForm.type, latitude: lat, longitude: lng, radiusMeters: radius }
        : { venueId: gateForm.venueId, name, type: gateForm.type, latitude: lat, longitude: lng, radiusMeters: radius };

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(body)
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to save gate');
      }

      setGateModal(null);
      fetchGates();

      if (!isEditing && data.gateSecret) {
        setNewlyGeneratedSecret({
          gateId: data.gate?.gateId,
          gateSecret: data.gateSecret,
          gateName: data.gate?.name || name,
          isReset: false
        });
        setSecretCopied(false);
      } else {
        setGateActionSuccess(data.message || 'Gate updated successfully!');
        setTimeout(() => setGateActionSuccess(''), 4000);
      }
    } catch (err) {
      setGateActionError(err.message);
    } finally {
      setGateActionLoading(false);
    }
  };

  const handleToggleGateStatus = async (gate) => {
    setTogglingGateId(gate._id);
    setGateActionError('');
    try {
      const res = await fetch(`/api/admin/gates/${gate._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ isActive: !gate.isActive })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to toggle gate status');
      }
      setGateActionSuccess(data.message || `Gate ${!gate.isActive ? 'enabled' : 'disabled'} successfully!`);
      setTimeout(() => setGateActionSuccess(''), 4000);
      fetchGates();
    } catch (err) {
      setGateActionError(err.message);
    } finally {
      setTogglingGateId(null);
    }
  };

  const handleResetGateCredential = async (gate) => {
    const confirmed = window.confirm(
      `Are you sure you want to reset the security credentials for '${gate.name}' (${gate.gateId})?\n\nAny physical kiosk currently connected with the old secret will be disconnected immediately.`
    );
    if (!confirmed) return;

    setResettingGateId(gate._id);
    setGateActionError('');
    try {
      const res = await fetch(`/api/admin/gates/${gate._id}/reset-credential`, {
        method: 'POST',
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to reset gate credential');
      }

      setNewlyGeneratedSecret({
        gateId: data.gateId || gate.gateId,
        gateSecret: data.gateSecret,
        gateName: gate.name,
        isReset: true
      });
      setSecretCopied(false);
      fetchGates();
    } catch (err) {
      setGateActionError(err.message);
    } finally {
      setResettingGateId(null);
    }
  };

  // Handle manual slot appointment (Vacant, Occupied, Reserved, Maintenance)
  const handleAppointSlotStatus = async (slotId, status) => {
    setUpdatingSlot(true);
    try {
      const res = await fetch(`/api/slots/${slotId}/status`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ status })
      });
      const data = await res.json();
      if (data.success) {
        fetchVenueSlots(selectedVenueId);
        fetchStats();
        if (onRefreshAll) onRefreshAll();
        if (activeSlotModal) {
          setActiveSlotModal(prev => ({ ...prev, status }));
        }
      }
    } catch (err) {
      console.error('Slot status update error:', err);
    } finally {
      setUpdatingSlot(false);
    }
  };

  // Open slot details & fetch upcoming bookings for this specific slot
  const handleOpenSlotModal = async (slot) => {
    setActiveSlotModal(slot);
    try {
      const res = await fetch(`/api/slots/${slot._id}/upcoming`);
      const data = await res.json();
      if (data.success) {
        setActiveSlotUpcoming(data.data);
      }
    } catch (e) {
      setActiveSlotUpcoming([]);
    }
  };

  // Update venue tariff rates
  const handleSaveRates = async (venueId) => {
    try {
      const res = await fetch(`/api/admin/venues/${venueId}/rates`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(newRates)
      });
      const data = await res.json();
      if (data.success) {
        setRateMessage('Tariffs updated successfully!');
        if (onRefreshAll) onRefreshAll();
        setTimeout(() => {
          setRateMessage('');
          setEditingRatesVenue(null);
        }, 1500);
      }
    } catch (err) {
      console.error('Update rates error:', err);
    }
  };

  // Reassign an upcoming booking to a vacant slot
  const handleReassignUpcoming = async (bookingId, newSlotId) => {
    if (!newSlotId) return;
    try {
      const res = await fetch(`/api/bookings/${bookingId}/reassign`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ newSlotId })
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        fetchVenueSlots(selectedVenueId);
        fetchStats();
        if (activeSlotModal) handleOpenSlotModal(activeSlotModal);
        if (onRefreshAll) onRefreshAll();
      } else {
        alert(data.message);
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Cancel an upcoming booking as admin
  const handleAdminCancelBooking = async (bookingId) => {
    if (!confirm('Cancel this upcoming reservation and issue full refund?')) return;
    try {
      const res = await fetch(`/api/bookings/${bookingId}/cancel`, { 
        method: 'POST',
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        fetchVenueSlots(selectedVenueId);
        fetchStats();
        if (activeSlotModal) handleOpenSlotModal(activeSlotModal);
        if (onRefreshAll) onRefreshAll();
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Location Management Handlers
  const openAddLocation = () => {
    setLocForm({
      name: '',
      category: 'mall',
      address: '',
      city: 'Vidisha',
      description: '',
      totalSlots: 16,
      hourlyPrice: 40,
      imageUrl: '',
      isActive: true
    });
    setUploadMode('url');
    setLocActionError('');
    setLocationModal('add');
  };

  const openEditLocation = (venue) => {
    setLocForm({
      name: venue.name,
      category: venue.category || 'mall',
      address: venue.address,
      city: venue.city || 'Vidisha',
      description: venue.description || '',
      totalSlots: venue.totalSlots || 16,
      hourlyPrice: venue.ratesPerHour?.car || 40,
      imageUrl: venue.imageUrl || '',
      isActive: venue.isActive !== false
    });
    setUploadMode('url');
    setLocActionError('');
    setLocationModal(venue);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      setUploadingImage(true);
      try {
        const res = await fetch('/api/venues/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
          },
          body: JSON.stringify({
            imageBase64: reader.result,
            filename: file.name
          })
        });
        const data = await res.json();
        if (data.success) {
          setLocForm(prev => ({ ...prev, imageUrl: data.url }));
        } else {
          alert(data.message || 'Image upload failed');
        }
      } catch (err) {
        alert('Upload error: ' + err.message);
      } finally {
        setUploadingImage(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveLocation = async (e) => {
    e.preventDefault();
    setLocActionError('');
    try {
      const isEditing = locationModal && locationModal !== 'add';
      const url = isEditing ? `/api/venues/${locationModal._id}` : '/api/venues';
      const method = isEditing ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          name: locForm.name,
          category: locForm.category,
          address: locForm.address,
          city: locForm.city,
          description: locForm.description,
          totalSlots: Number(locForm.totalSlots),
          hourlyPrice: Number(locForm.hourlyPrice),
          imageUrl: locForm.imageUrl,
          isActive: locForm.isActive
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to save location');
      }

      setLocActionSuccess(data.message || 'Location saved successfully!');
      setTimeout(() => setLocActionSuccess(''), 4000);
      setLocationModal(null);
      fetchAdminVenues();
      fetchStats();
      if (onRefreshAll) onRefreshAll();
    } catch (err) {
      setLocActionError(err.message);
    }
  };

  const handleToggleActive = async (venue) => {
    try {
      const res = await fetch(`/api/venues/${venue._id}/toggle-active`, {
        method: 'PATCH',
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        fetchAdminVenues();
        if (onRefreshAll) onRefreshAll();
      }
    } catch (err) {
      console.error('Toggle active error:', err);
    }
  };

  const handleDeleteLocation = async (venue) => {
    if (!confirm(`Are you sure you want to delete parking location '${venue.name}'? All associated slots will also be removed.`)) {
      return;
    }
    setLocActionError('');
    try {
      const res = await fetch(`/api/venues/${venue._id}`, {
        method: 'DELETE',
        headers: authToken ? { 'Authorization': `Bearer ${authToken}` } : {}
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Failed to delete location');
      }

      setLocActionSuccess(data.message);
      setTimeout(() => setLocActionSuccess(''), 4000);
      fetchAdminVenues();
      fetchStats();
      if (onRefreshAll) onRefreshAll();
    } catch (err) {
      alert(err.message);
    }
  };

  const effectiveVenues = locationList.length > 0 ? locationList : venues;
  const selectedVenue = effectiveVenues.find(v => v._id === selectedVenueId) || effectiveVenues[0] || venues[0];
  const filteredGates = gateFilterVenueId === 'all'
    ? gatesList
    : gatesList.filter(g => String(g.venueId?._id || g.venueId) === String(gateFilterVenueId));

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Central Admin Management Dashboard
          </h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-dim)', margin: 0 }}>
            Full system authority: appoint slot states, manage upcoming reservations, live parking timers, & tariffs.
          </p>
        </div>

        <button 
          onClick={() => {
            fetchStats();
            fetchVenueSlots(selectedVenueId);
            fetchUsers();
            fetchAdminVenues();
            fetchGates();
            fetchReceiptsSummary();
            fetchPendingCash();
          }} 
          className="btn btn-secondary btn-sm"
        >
          <RefreshCw size={14} />
          <span>Refresh Live Data</span>
        </button>
      </div>

      {/* KPI Stats Cards */}
      {stats && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          
          <div className="card" style={{ padding: '1rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Total Network Capacity</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--text-main)' }}>
              {stats.stats.totalSlots} Slots
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Across {stats.stats.totalVenues} venues</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--color-vacant)' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Vacant Spaces</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--color-vacant)' }}>
              {stats.stats.vacantSlots} Free
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Ready for instant booking</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--color-occupied)' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Occupied / Parked</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--color-occupied)' }}>
              {stats.stats.occupiedSlots}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Vehicles currently parked</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--color-reserved)' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Upcoming Reservations</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--color-reserved)' }}>
              {stats.stats.upcomingBookings}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Pre-booked from homes</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--accent-ai)' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Total Revenue</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--accent-ai)' }}>
              ₹{stats.stats.totalRevenue}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Settled & Cash confirmed</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid #38bdf8' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Base Parking Collected</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#38bdf8' }}>
              ₹{stats.stats.totalAdvancePayments ?? receiptsSummary?.stats?.totalAdvance ?? 0}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Confirmed exit base fees</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid #10b981' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Overtime Collections</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#10b981' }}>
              ₹{stats.stats.totalOvertimeCollections ?? receiptsSummary?.stats?.totalOvertime ?? 0}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Exit overtime tariffs collected</span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid #f43f5e' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Pending Exit Dues</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#f43f5e' }}>
              ₹{stats.stats.totalPendingPayments ?? receiptsSummary?.stats?.totalPendingOvertime ?? 0}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {stats.stats.pendingVehiclesCount || 0} active vehicle(s) unpaid
            </span>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '3px solid #8b5cf6' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Digital Receipts</span>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#8b5cf6' }}>
              {stats.stats.totalCompletedReceipts ?? receiptsSummary?.stats?.totalReceiptsCount ?? 0}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {receiptsSummary?.stats?.clearedExitsCount || 0} exits physically cleared
            </span>
          </div>

        </div>
      )}

      {/* Location Management Success / Error Alert */}
      {locActionSuccess && (
        <div style={{
          background: 'rgba(16, 185, 129, 0.15)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          color: '#34d399',
          padding: '0.75rem 1.25rem',
          borderRadius: '10px',
          marginBottom: '1.5rem',
          fontSize: '0.85rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          <CheckCircle size={16} />
          <span>{locActionSuccess}</span>
        </div>
      )}
      {locActionError && (
        <div style={{
          background: 'rgba(239, 68, 68, 0.15)',
          border: '1px solid rgba(239, 68, 68, 0.35)',
          color: '#f87171',
          padding: '0.75rem 1.25rem',
          borderRadius: '10px',
          marginBottom: '1.5rem',
          fontSize: '0.85rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          <AlertCircle size={16} />
          <span>{locActionError}</span>
        </div>
      )}

      {/* Dynamic Parking Locations Management Section */}
      <div className="card" style={{ marginBottom: '1.5rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Parking Locations Management
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Dynamic database management: add new destinations, adjust slot capacity, edit pricing, or toggle active status.
            </p>
          </div>
          <button
            onClick={openAddLocation}
            className="btn btn-primary btn-sm"
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.95rem' }}
          >
            <Plus size={16} />
            <span>Add New Location</span>
          </button>
        </div>

        {effectiveVenues && effectiveVenues.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)' }}>
                <th style={{ padding: '0.65rem 0.5rem' }}>Location</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Category</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Address</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Total / Free Slots</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Hourly Tariff</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Status</th>
                <th style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {effectiveVenues.map((venue) => {
                const isActive = venue.isActive !== false;
                return (
                  <tr key={venue._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <img
                          src={venue.imageUrl || 'https://images.unsplash.com/photo-1506521781263-d8422e82f27a?w=400&auto=format&fit=crop&q=60'}
                          alt={venue.name}
                          style={{ width: '42px', height: '36px', borderRadius: '6px', objectFit: 'cover' }}
                        />
                        <div>
                          <strong style={{ color: 'var(--text-main)', display: 'block' }}>{venue.name}</strong>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{venue.city || 'Vidisha'}</span>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <span className="badge" style={{ textTransform: 'capitalize', background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)' }}>
                        {venue.category}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-muted)', maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {venue.address}
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{venue.totalSlots} Slots</span>
                      <span style={{ fontSize: '0.75rem', color: 'var(--color-vacant)', display: 'block' }}>
                        {venue.vacantSlots !== undefined ? `${venue.vacantSlots} free` : 'Active in DB'}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      ₹{venue.ratesPerHour?.car || 40}/hr
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <button
                        onClick={() => handleToggleActive(venue)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          padding: 0
                        }}
                        title={`Click to set ${isActive ? 'Inactive' : 'Active'}`}
                      >
                        {isActive ? (
                          <span className="badge badge-vacant" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <ToggleRight size={14} /> Active
                          </span>
                        ) : (
                          <span className="badge badge-maint" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <ToggleLeft size={14} /> Inactive
                          </span>
                        )}
                      </button>
                    </td>
                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                        <button
                          onClick={() => openEditLocation(venue)}
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}
                          title="Edit location details"
                        >
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        <button
                          onClick={() => handleDeleteLocation(venue)}
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem', color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }}
                          title="Safely delete location"
                        >
                          <Trash2 size={13} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem' }}>No parking locations found.</p>
        )}
      </div>

      {/* Gates & Geofences Terminal Management Section */}
      <div className="card" style={{ marginBottom: '1.5rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Radio size={18} color="var(--accent-ai)" />
              <span>Gates & Geofences</span>
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Physical entry & exit barrier terminals with Haversine GPS geofencing & kiosk authentication.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <select
              value={gateFilterVenueId}
              onChange={(e) => setGateFilterVenueId(e.target.value)}
              style={{ fontSize: '0.8rem', padding: '0.4rem 0.65rem' }}
            >
              <option value="all">All Parking Facilities ({gatesList.length})</option>
              {effectiveVenues.map((v) => (
                <option key={v._id} value={v._id}>
                  {v.name}
                </option>
              ))}
            </select>

            <button
              onClick={openAddGate}
              className="btn btn-primary"
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', padding: '0.45rem 0.85rem' }}
            >
              <Plus size={14} />
              <span>Register Gate</span>
            </button>
          </div>
        </div>

        {/* Action feedback banners */}
        {gateActionSuccess && (
          <div style={{
            background: 'rgba(34, 197, 94, 0.12)',
            border: '1px solid rgba(34, 197, 94, 0.35)',
            color: '#22c55e',
            padding: '0.6rem 0.9rem',
            borderRadius: '6px',
            fontSize: '0.825rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <CheckCircle size={16} />
            <span>{gateActionSuccess}</span>
          </div>
        )}

        {gateActionError && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: '#ef4444',
            padding: '0.6rem 0.9rem',
            borderRadius: '6px',
            fontSize: '0.825rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <AlertCircle size={16} />
            <span>{gateActionError}</span>
          </div>
        )}

        {loadingGates ? (
          <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem', margin: '0.5rem 0' }}>
            Loading smart gate terminals...
          </p>
        ) : filteredGates.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '0.65rem 0.5rem' }}>Gate Name / Identifier</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Assigned Venue</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Barrier Type</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>GPS Geofence</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Terminal Status</th>
                <th style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredGates.map((gate) => {
                const isActive = gate.isActive !== false;
                const venueName = gate.venueId?.name || (effectiveVenues.find(v => String(v._id) === String(gate.venueId))?.name) || 'Unknown Location';
                const isToggling = togglingGateId === gate._id;
                const isResetting = resettingGateId === gate._id;

                return (
                  <tr key={gate._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <div style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '8px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: gate.type === 'entry' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                          color: gate.type === 'entry' ? '#22c55e' : '#ef4444'
                        }}>
                          <Radio size={16} />
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)', display: 'block', fontSize: '0.88rem' }}>
                            {gate.name}
                          </strong>
                          <span style={{
                            fontFamily: 'monospace',
                            fontSize: '0.72rem',
                            color: 'var(--accent-ai)',
                            background: 'var(--bg-secondary)',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            border: '1px solid var(--border-subtle)'
                          }}>
                            {gate.gateId}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-muted)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <MapPin size={13} color="var(--accent-ai)" />
                        <span style={{ fontWeight: 500 }}>{venueName}</span>
                      </div>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      {gate.type === 'entry' ? (
                        <span className="badge" style={{
                          background: 'rgba(34, 197, 94, 0.15)',
                          color: '#22c55e',
                          border: '1px solid rgba(34, 197, 94, 0.3)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          fontWeight: 600,
                          fontSize: '0.75rem'
                        }}>
                          🟢 ENTRY
                        </span>
                      ) : (
                        <span className="badge" style={{
                          background: 'rgba(239, 68, 68, 0.15)',
                          color: '#ef4444',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          fontWeight: 600,
                          fontSize: '0.75rem'
                        }}>
                          🔴 EXIT
                        </span>
                      )}
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', fontFamily: 'monospace' }}>
                        {Number(gate.latitude).toFixed(4)}°, {Number(gate.longitude).toFixed(4)}°
                      </div>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block' }}>
                        Geofence: {gate.radiusMeters || 100}m radius
                      </span>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem' }}>
                      <button
                        onClick={() => handleToggleGateStatus(gate)}
                        disabled={isToggling}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          cursor: isToggling ? 'not-allowed' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          padding: 0,
                          color: isActive ? 'var(--color-vacant)' : 'var(--text-dim)',
                          opacity: isToggling ? 0.6 : 1
                        }}
                        title={isActive ? 'Click to Disable Terminal' : 'Click to Enable Terminal'}
                      >
                        {isActive ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                        <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                          {isToggling ? 'Updating...' : isActive ? 'Active' : 'Disabled'}
                        </span>
                      </button>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
                        <button
                          onClick={() => openEditGate(gate)}
                          className="btn btn-secondary btn-sm"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.75rem', padding: '0.3rem 0.6rem' }}
                          title="Edit Gate and Geofence coordinates"
                        >
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        <button
                          onClick={() => handleResetGateCredential(gate)}
                          disabled={isResetting}
                          className="btn btn-secondary btn-sm"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.25rem',
                            fontSize: '0.75rem',
                            padding: '0.3rem 0.6rem',
                            color: '#f59e0b',
                            borderColor: 'rgba(245, 158, 11, 0.35)',
                            opacity: isResetting ? 0.6 : 1
                          }}
                          title="Generate new kiosk security secret"
                        >
                          <Key size={13} />
                          <span>{isResetting ? 'Resetting...' : 'Reset Key'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div style={{
            padding: '1.5rem',
            textAlign: 'center',
            background: 'var(--bg-secondary)',
            borderRadius: '8px',
            border: '1px dashed var(--border-subtle)',
            margin: '0.5rem 0'
          }}>
            <Radio size={28} color="var(--text-dim)" style={{ marginBottom: '0.5rem' }} />
            <p style={{ color: 'var(--text-main)', fontWeight: 600, fontSize: '0.88rem', margin: '0 0 0.25rem 0' }}>
              No Smart Gate Terminals Found
            </p>
            <p style={{ color: 'var(--text-dim)', fontSize: '0.78rem', margin: '0 0 1rem 0' }}>
              Register physical barrier terminals to enable automated GPS and dual-QR kiosk entry & exit.
            </p>
            <button
              onClick={openAddGate}
              className="btn btn-primary btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <Plus size={13} />
              <span>Register First Gate</span>
            </button>
          </div>
        )}
      </div>

      {/* Pending Cash Payments Confirmation Section */}
      <div className="card" style={{ marginBottom: '1.5rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Banknote size={18} color="#f59e0b" />
              <span>Pending Cash Payments (Exit Confirmation)</span>
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Verify cash received at the exit booth before the driver can complete exit clearance.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span className="badge badge-reserved">
              {pendingCashList.length} Pending Cash
            </span>
            <button
              onClick={fetchPendingCash}
              disabled={loadingPendingCash}
              className="btn btn-secondary btn-sm"
              style={{ padding: '0.35rem 0.65rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RefreshCw size={13} className={loadingPendingCash ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {cashActionMessage && (
          <div style={{
            background: 'rgba(16, 185, 129, 0.14)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            color: '#34d399',
            padding: '0.65rem 0.9rem',
            borderRadius: '8px',
            fontSize: '0.82rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.45rem'
          }}>
            <CheckCircle size={15} />
            <span>{cashActionMessage}</span>
          </div>
        )}

        {cashActionError && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: '#f87171',
            padding: '0.65rem 0.9rem',
            borderRadius: '8px',
            fontSize: '0.82rem',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.45rem'
          }}>
            <AlertCircle size={15} />
            <span>{cashActionError}</span>
          </div>
        )}

        {pendingCashList.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)' }}>
                <th style={{ padding: '0.65rem 0.5rem' }}>Booking ID</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Customer</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Vehicle</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Venue & Slot</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Amount Due</th>
                <th style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {pendingCashList.map((item) => (
                <tr key={item._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '0.7rem 0.5rem', fontFamily: 'monospace', fontWeight: 700, color: 'var(--accent-ai)' }}>
                    {item.bookingCode}
                  </td>
                  <td style={{ padding: '0.7rem 0.5rem' }}>
                    <strong style={{ color: 'var(--text-main)', display: 'block' }}>{item.userName}</strong>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{item.userPhone}</span>
                  </td>
                  <td style={{ padding: '0.7rem 0.5rem', fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-main)' }}>
                    {item.vehicleNumber}
                  </td>
                  <td style={{ padding: '0.7rem 0.5rem' }}>
                    <strong style={{ color: 'var(--text-main)', display: 'block' }}>{item.venueName}</strong>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>Slot {item.slotNumber} • {item.durationHours}h</span>
                  </td>
                  <td style={{ padding: '0.7rem 0.5rem' }}>
                    <strong style={{ color: '#f59e0b', fontSize: '0.95rem' }}>₹{item.amountDue}</strong>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)', display: 'block' }}>
                      Base ₹{item.baseAmount}{item.overtimeFee > 0 ? ` + OT ₹${item.overtimeFee}` : ''}
                    </span>
                  </td>
                  <td style={{ padding: '0.7rem 0.5rem', textAlign: 'right' }}>
                    <button
                      onClick={() => handleConfirmCashReceived(item._id)}
                      disabled={confirmingCashId === item._id}
                      className="btn btn-success btn-sm"
                      style={{ fontSize: '0.75rem', padding: '0.38rem 0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                    >
                      <CheckCircle size={13} />
                      <span>{confirmingCashId === item._id ? 'Confirming...' : 'Confirm Cash Received'}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p style={{ color: 'var(--text-dim)', fontSize: '0.84rem', margin: '0.25rem 0' }}>
            {loadingPendingCash ? 'Checking pending cash payments...' : 'No pending offline cash payments awaiting confirmation.'}
          </p>
        )}
      </div>

      {/* Exit Receipts & Barrier Clearance Management Section */}
      <div style={{ marginBottom: '1.5rem' }}>
        {/* Interactive Guard / Staff Scanner & Verifier */}
        <ReceiptVerifier 
          authToken={authToken} 
          onExitCleared={() => {
            fetchStats();
            fetchReceiptsSummary();
            if (onRefreshAll) onRefreshAll();
          }} 
        />

        {/* Digital Receipts & Clearance Log Table */}
        <div className="card" style={{ overflowX: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <FileText size={18} color="var(--accent-ai)" />
                <span>Exit Receipts & Verification History</span>
              </h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                Live audit trail of issued digital exit passes, settled overtime payments, and barrier clearances.
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '0.25rem', background: 'var(--bg-secondary)', padding: '0.2rem', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                {['all', 'valid', 'cleared'].map((f) => (
                  <button
                    key={f}
                    onClick={() => setReceiptFilter(f)}
                    style={{
                      padding: '0.3rem 0.65rem',
                      borderRadius: '6px',
                      border: 'none',
                      background: receiptFilter === f ? 'var(--accent-ai)' : 'transparent',
                      color: receiptFilter === f ? '#ffffff' : 'var(--text-dim)',
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textTransform: 'capitalize'
                    }}
                  >
                    {f === 'all' ? 'All Receipts' : f === 'valid' ? 'Awaiting Exit' : 'Exit Cleared'}
                  </button>
                ))}
              </div>

              <button
                onClick={fetchReceiptsSummary}
                disabled={loadingReceipts}
                className="btn btn-secondary btn-sm"
                style={{ padding: '0.35rem 0.65rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <RefreshCw size={13} className={loadingReceipts ? 'spin' : ''} />
                <span>Refresh Log</span>
              </button>
            </div>
          </div>

          {receiptsSummary?.recentReceipts && receiptsSummary.recentReceipts.length > 0 ? (
            (() => {
              const filteredReceipts = receiptsSummary.recentReceipts.filter((r) => {
                if (receiptFilter === 'valid') return !r.exitCleared && r.status === 'valid';
                if (receiptFilter === 'cleared') return r.exitCleared || r.status === 'used';
                return true;
              });

              return filteredReceipts.length > 0 ? (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)' }}>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Receipt #</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Vehicle / Driver</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Slot & Venue</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Duration</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Charges</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Pass Status</th>
                      <th style={{ padding: '0.65rem 0.5rem' }}>Barrier Clearance</th>
                      <th style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReceipts.map((r) => {
                      const isExitCleared = r.exitCleared || r.status === 'used';
                      return (
                        <tr key={r._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--accent-ai)', display: 'block' }}>
                              {r.receiptNumber}
                            </span>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                              Ref: {r.bookingCode}
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <strong style={{ color: 'var(--text-main)', display: 'block' }}>
                              {r.vehicleNumber}
                            </strong>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                              {r.userName}
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <strong style={{ color: 'var(--text-main)', display: 'block' }}>
                              Slot {r.slotNumber}
                            </strong>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                              {r.venueName}
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <span style={{ color: 'var(--text-main)' }}>
                              {r.actualHours} hrs
                            </span>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)', display: 'block' }}>
                              Booked: {r.reservedHours}h
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <span style={{ fontWeight: 700, color: 'var(--accent-ai)' }}>
                              ₹{r.totalPaid}
                            </span>
                            <span style={{ fontSize: '0.7rem', color: r.overtimeFee > 0 ? '#f43f5e' : 'var(--text-dim)', display: 'block' }}>
                              {r.overtimeFee > 0 ? `Adv: ₹${r.advancePaid} + OT: ₹${r.overtimeFee}` : `Adv: ₹${r.advancePaid}`}
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            <span style={{
                              padding: '0.2rem 0.5rem',
                              borderRadius: '999px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              background: isExitCleared ? 'rgba(100, 116, 139, 0.2)' : 'rgba(16, 185, 129, 0.15)',
                              color: isExitCleared ? '#94a3b8' : '#10b981',
                              border: `1px solid ${isExitCleared ? '#64748b' : '#10b981'}`
                            }}>
                              {isExitCleared ? 'EXIT CLEARED' : 'VALID PASS'}
                            </span>
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem' }}>
                            {r.exitCleared ? (
                              <div>
                                <span style={{ fontSize: '0.75rem', color: '#10b981', fontWeight: 600, display: 'block' }}>
                                  ✓ Cleared
                                </span>
                                <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                                  {r.exitClearedAt ? new Date(r.exitClearedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''} by {r.verifiedBy || 'Gate'}
                                </span>
                              </div>
                            ) : (
                              <span style={{ fontSize: '0.74rem', color: '#f59e0b', fontWeight: 600 }}>
                                ⏳ Pending Exit
                              </span>
                            )}
                          </td>

                          <td style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>
                            <button
                              onClick={() => setViewingAdminReceipt(r)}
                              className="btn btn-secondary btn-sm"
                              style={{ padding: '0.25rem 0.55rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                            >
                              <FileText size={12} />
                              <span>View Pass</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem', padding: '1rem 0' }}>
                  No receipts match the filter "{receiptFilter}".
                </p>
              );
            })()
          ) : (
            <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem', padding: '1rem 0' }}>
              No digital receipts generated yet. Customer exit payments will appear here in real time.
            </p>
          )}
        </div>
      </div>

      {/* Registered Users Management Section */}
      <div className="card" style={{ marginBottom: '1.5rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Users size={18} color="var(--accent-ai)" />
              <span>Registered Users</span>
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Live database records of registered accounts in MongoDB with verified registration timestamps.
            </p>
          </div>
          <span className="badge badge-ai">
            {registeredUsers.length} Registered Accounts
          </span>
        </div>

        {registeredUsers && registeredUsers.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)' }}>
                <th style={{ padding: '0.65rem 0.5rem' }}>Name / User</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Email Address</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Phone Number</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Role</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Registration Date & Time</th>
              </tr>
            </thead>
            <tbody>
              {registeredUsers.map((user) => (
                <tr key={user._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '0.75rem 0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                      <div style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        background: user.role === 'admin' ? 'rgba(234, 179, 8, 0.2)' : 'rgba(14, 165, 233, 0.2)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: user.role === 'admin' ? '#facc15' : 'var(--accent-ai)',
                        fontWeight: 700,
                        fontSize: '0.8rem'
                      }}>
                        {user.name?.charAt(0)?.toUpperCase() || 'U'}
                      </div>
                      <div>
                        <strong style={{ color: 'var(--text-main)', display: 'block' }}>{user.name}</strong>
                        {user.vehicleNumber && (
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)', fontFamily: 'monospace' }}>
                            {user.vehicleNumber}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-muted)' }}>
                    {user.email}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', fontFamily: 'monospace', color: 'var(--text-main)' }}>
                    {user.phone || 'N/A'}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem' }}>
                    <span className={`badge ${user.role === 'admin' ? 'badge-ai' : 'badge-vacant'}`} style={{ textTransform: 'uppercase', fontSize: '0.65rem' }}>
                      {user.role}
                    </span>
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-dim)', fontSize: '0.8rem' }}>
                    {user.createdAt ? new Date(user.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'N/A'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem', margin: '0.5rem 0' }}>
            {loadingUsers ? 'Loading registered users from database...' : 'No registered users found.'}
          </p>
        )}
      </div>

      {/* Add / Edit Location Modal */}
      {locationModal && (
        <div className="modal-overlay" onClick={() => setLocationModal(null)} style={{ zIndex: 1100 }}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '580px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                  {locationModal === 'add' ? 'Add New Parking Location' : `Edit: ${locationModal.name}`}
                </h3>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                  Persistent MongoDB-backed parking facility with auto-generated 2D floor slots.
                </p>
              </div>
              <button onClick={() => setLocationModal(null)} style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.5rem' }}>
              {locActionError && (
                <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '8px', padding: '0.75rem', color: '#fca5a5', fontSize: '0.85rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <AlertCircle size={16} />
                  <span>{locActionError}</span>
                </div>
              )}

              <form onSubmit={handleSaveLocation} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Location Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Apollo Super-Specialty Hospital"
                      value={locForm.name}
                      onChange={(e) => setLocForm(prev => ({ ...prev, name: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Category *
                    </label>
                    <select
                      value={locForm.category}
                      onChange={(e) => setLocForm(prev => ({ ...prev, category: e.target.value }))}
                      style={{ width: '100%' }}
                    >
                      <option value="hospital">Hospital (Emergency Priority)</option>
                      <option value="mall">Mall & Retail</option>
                      <option value="campus">College & Campus</option>
                      <option value="commercial">Commercial & Tech Park</option>
                      <option value="transit">Transit & Transport Hub</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Street Address *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Civil Lines Main Road"
                      value={locForm.address}
                      onChange={(e) => setLocForm(prev => ({ ...prev, address: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      City
                    </label>
                    <input
                      type="text"
                      placeholder="Vidisha"
                      value={locForm.city}
                      onChange={(e) => setLocForm(prev => ({ ...prev, city: e.target.value }))}
                    />
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                    Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Short description of the parking venue, gate barriers, or amenities..."
                    value={locForm.description}
                    onChange={(e) => setLocForm(prev => ({ ...prev, description: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Total Parking Capacity (Slots) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      required
                      value={locForm.totalSlots}
                      onChange={(e) => setLocForm(prev => ({ ...prev, totalSlots: e.target.value }))}
                    />
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                      Auto-generates floor slots in DB
                    </span>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Hourly Rate (₹ INR) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={locForm.hourlyPrice}
                      onChange={(e) => setLocForm(prev => ({ ...prev, hourlyPrice: e.target.value }))}
                    />
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
                      Standard car hourly parking tariff
                    </span>
                  </div>
                </div>

                {/* Image Section */}
                <div style={{ background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                    <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Venue Image
                    </label>
                    <div style={{ display: 'flex', gap: '0.35rem' }}>
                      <button
                        type="button"
                        onClick={() => setUploadMode('url')}
                        className="btn btn-secondary btn-sm"
                        style={{
                          fontSize: '0.72rem',
                          padding: '0.2rem 0.5rem',
                          background: uploadMode === 'url' ? 'rgba(14, 165, 233, 0.2)' : 'transparent',
                          color: uploadMode === 'url' ? 'var(--accent-ai)' : 'var(--text-dim)'
                        }}
                      >
                        Image URL
                      </button>
                      <button
                        type="button"
                        onClick={() => setUploadMode('file')}
                        className="btn btn-secondary btn-sm"
                        style={{
                          fontSize: '0.72rem',
                          padding: '0.2rem 0.5rem',
                          background: uploadMode === 'file' ? 'rgba(14, 165, 233, 0.2)' : 'transparent',
                          color: uploadMode === 'file' ? 'var(--accent-ai)' : 'var(--text-dim)'
                        }}
                      >
                        Upload from Computer
                      </button>
                    </div>
                  </div>

                  {uploadMode === 'url' ? (
                    <input
                      type="url"
                      placeholder="https://images.unsplash.com/... or paste image URL"
                      value={locForm.imageUrl}
                      onChange={(e) => setLocForm(prev => ({ ...prev, imageUrl: e.target.value }))}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    <div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleFileUpload}
                        style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}
                      />
                      {uploadingImage && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--accent-ai)', marginLeft: '0.5rem' }}>
                          Uploading...
                        </span>
                      )}
                    </div>
                  )}

                  {locForm.imageUrl && (
                    <div style={{ marginTop: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                      <img
                        src={locForm.imageUrl}
                        alt="Preview"
                        style={{ width: '60px', height: '40px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-subtle)' }}
                      />
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>Preview</span>
                    </div>
                  )}
                </div>

                {/* Active Checkbox */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <input
                    type="checkbox"
                    id="locIsActive"
                    checked={locForm.isActive}
                    onChange={(e) => setLocForm(prev => ({ ...prev, isActive: e.target.checked }))}
                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <label htmlFor="locIsActive" style={{ fontSize: '0.825rem', color: 'var(--text-main)', cursor: 'pointer' }}>
                    Active & Available on Public Booking Page
                  </label>
                </div>

                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ flex: 1, padding: '0.75rem' }}
                  >
                    {locationModal === 'add' ? 'Create Location' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocationModal(null)}
                    className="btn btn-secondary"
                    style={{ padding: '0.75rem 1.25rem' }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Live Active Parked Vehicles Table (Live Timers & Running Cost) */}
      <div className="card" style={{ marginBottom: '1.5rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Live Active Parked Vehicles (Time Occupied & Bill Monitor)
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Real-time monitoring of vehicles occupying slots, parked duration, and accrued charges.
            </p>
          </div>
          <span className="badge badge-occupied">
            {stats?.activeVehicles?.length || 0} Vehicles Inside
          </span>
        </div>

        {stats?.activeVehicles?.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', color: 'var(--text-dim)' }}>
                <th style={{ padding: '0.65rem 0.5rem' }}>Slot</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Vehicle Plate</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Driver</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Venue</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Check-In Time</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Occupied Time</th>
                <th style={{ padding: '0.65rem 0.5rem' }}>Current Cost</th>
                <th style={{ padding: '0.65rem 0.5rem', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {stats.activeVehicles.map((vehicle) => (
                <tr key={vehicle._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '0.75rem 0.5rem', fontWeight: 800, color: 'var(--color-occupied)' }}>
                    {vehicle.slotNumber}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-main)' }}>
                    {vehicle.vehicleNumber}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-muted)' }}>
                    {vehicle.userName}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-dim)' }}>
                    {vehicle.venueId?.name}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--text-muted)' }}>
                    {vehicle.checkInTime ? new Date(vehicle.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', color: 'var(--accent-ai)', fontWeight: 600 }}>
                    {vehicle.minutesParked} mins ({Math.ceil(vehicle.minutesParked / 60 * 10) / 10} hrs)
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', fontWeight: 700, color: 'var(--color-vacant)' }}>
                    ₹{vehicle.liveEstimatedCost}
                  </td>
                  <td style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>
                    <button
                      onClick={() => handleAppointSlotStatus(vehicle.slotId?._id || vehicle.slotId, 'vacant')}
                      className="btn btn-secondary btn-sm"
                      style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem' }}
                      title="Force Free Slot"
                    >
                      Force Free
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p style={{ color: 'var(--text-dim)', fontSize: '0.85rem', margin: '1rem 0' }}>
            No vehicles currently parked inside. Scan an Entry QR in the Gate Kiosk to test.
          </p>
        )}
      </div>

      {/* Manual Slot Manager (Appoint space as Vacant, Occupied, Reserved, Maintenance) */}
      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Slot Manager & State Appointer
            </h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
              Click any slot to manually appoint its status or view upcoming reservations.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>Select Venue:</span>
            <select
              value={selectedVenueId}
              onChange={(e) => setSelectedVenueId(e.target.value)}
              style={{ width: 'auto', padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}
            >
              {venues.map(v => (
                <option key={v._id} value={v._id}>{v.name}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Slot Grid for Admin Selection */}
        <div className="slot-grid">
          {venueSlots.map((slot) => {
            const hasUpcoming = slot.upcomingBookings && slot.upcomingBookings.length > 0;

            return (
              <div
                key={slot._id}
                className={`slot-item ${slot.status}`}
                onClick={() => handleOpenSlotModal(slot)}
                style={{ padding: '0.85rem 0.5rem', minHeight: '110px' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: '0.68rem', color: 'var(--text-dim)' }}>
                  <span>{slot.floor?.split(' ')[0]}</span>
                  <span style={{ textTransform: 'capitalize' }}>{slot.type}</span>
                </div>

                <div style={{ margin: '0.35rem 0' }}>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    {slot.slotNumber}
                  </div>
                  {slot.activeVehicleNumber && (
                    <div style={{ fontSize: '0.65rem', color: 'var(--accent-ai)', fontFamily: 'monospace' }}>
                      {slot.activeVehicleNumber}
                    </div>
                  )}
                </div>

                <div style={{ width: '100%' }}>
                  <span className={`badge badge-${slot.status}`} style={{ fontSize: '0.65rem', padding: '0.15rem 0.45rem' }}>
                    {slot.status}
                  </span>
                  {hasUpcoming && (
                    <div style={{ fontSize: '0.62rem', color: 'var(--color-reserved)', marginTop: '2px' }}>
                      ● {slot.upcomingBookings.length} upcoming
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Dynamic Tariff Pricing Manager */}
      {selectedVenue && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Dynamic Tariff & Rate Configuration ({selectedVenue.name})
              </h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                Update hourly pricing for peak/off-peak adjustments.
              </p>
            </div>
            {rateMessage && (
              <span className="badge badge-vacant">{rateMessage}</span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', alignItems: 'flex-end' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                🚗 Car Rate (₹/hr)
              </label>
              <input
                type="number"
                defaultValue={selectedVenue.ratesPerHour?.car || 40}
                onChange={(e) => setNewRates(prev => ({ ...prev, car: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                🛵 Two-Wheeler Rate (₹/hr)
              </label>
              <input
                type="number"
                defaultValue={selectedVenue.ratesPerHour?.bike || 20}
                onChange={(e) => setNewRates(prev => ({ ...prev, bike: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                ⚡ EV Charging Bay Rate (₹/hr)
              </label>
              <input
                type="number"
                defaultValue={selectedVenue.ratesPerHour?.ev || 60}
                onChange={(e) => setNewRates(prev => ({ ...prev, ev: Number(e.target.value) }))}
              />
            </div>
            <div>
              <button
                onClick={() => handleSaveRates(selectedVenue._id)}
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.75rem' }}
              >
                Save New Rates
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Slot Override Modal */}
      {activeSlotModal && (
        <div className="modal-overlay" onClick={() => setActiveSlotModal(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                  Manage Slot {activeSlotModal.slotNumber}
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', margin: 0 }}>
                  {activeSlotModal.floor} • {activeSlotModal.section} ({activeSlotModal.type})
                </p>
              </div>
              <span className={`badge badge-${activeSlotModal.status}`}>
                {activeSlotModal.status}
              </span>
            </div>

            <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              
              {/* Appoint Status Buttons */}
              <div>
                <label style={{ display: 'block', fontSize: '0.825rem', color: 'var(--text-muted)', marginBottom: '0.65rem' }}>
                  Admin Action: Appoint Slot State:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                  <button
                    onClick={() => handleAppointSlotStatus(activeSlotModal._id, 'vacant')}
                    disabled={updatingSlot}
                    className="btn btn-secondary"
                    style={{ borderColor: 'var(--color-vacant)', color: 'var(--color-vacant)' }}
                  >
                    Set as VACANT
                  </button>
                  <button
                    onClick={() => handleAppointSlotStatus(activeSlotModal._id, 'occupied')}
                    disabled={updatingSlot}
                    className="btn btn-secondary"
                    style={{ borderColor: 'var(--color-occupied)', color: 'var(--color-occupied)' }}
                  >
                    Set as OCCUPIED
                  </button>
                  <button
                    onClick={() => handleAppointSlotStatus(activeSlotModal._id, 'reserved')}
                    disabled={updatingSlot}
                    className="btn btn-secondary"
                    style={{ borderColor: 'var(--color-reserved)', color: 'var(--color-reserved)' }}
                  >
                    Set as RESERVED
                  </button>
                  <button
                    onClick={() => handleAppointSlotStatus(activeSlotModal._id, 'maintenance')}
                    disabled={updatingSlot}
                    className="btn btn-secondary"
                    style={{ borderColor: 'var(--color-maint)', color: 'var(--color-maint)' }}
                  >
                    Set to MAINTENANCE
                  </button>
                </div>
              </div>

              {/* Upcoming Bookings for this slot */}
              <div>
                <label style={{ display: 'block', fontSize: '0.825rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
                  Manage Upcoming Bookings on Slot {activeSlotModal.slotNumber}:
                </label>
                {activeSlotUpcoming.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {activeSlotUpcoming.map(b => (
                      <div 
                        key={b._id}
                        style={{
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: '8px',
                          padding: '0.85rem',
                          fontSize: '0.825rem'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                          <strong style={{ color: 'var(--text-main)' }}>{b.userName}</strong>
                          <span style={{ color: 'var(--accent-ai)', fontFamily: 'monospace' }}>{b.vehicleNumber}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-dim)', fontSize: '0.75rem', marginBottom: '0.65rem' }}>
                          <span>Arriving: {new Date(b.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          <span className="badge badge-reserved" style={{ fontSize: '0.65rem' }}>{b.bookingCode}</span>
                        </div>

                        {/* Admin Action: Reassign or Cancel this upcoming booking */}
                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', paddingTop: '0.5rem', borderTop: '1px solid var(--border-subtle)' }}>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) {
                                handleReassignUpcoming(b._id, e.target.value);
                                e.target.value = "";
                              }
                            }}
                            style={{ fontSize: '0.75rem', padding: '0.3rem 0.5rem', flex: 1 }}
                          >
                            <option value="">Move to Vacant Slot...</option>
                            {venueSlots
                              .filter(s => s.status === 'vacant' && s._id !== activeSlotModal._id)
                              .map(vac => (
                                <option key={vac._id} value={vac._id}>
                                  Slot {vac.slotNumber} ({vac.floor})
                                </option>
                              ))}
                          </select>

                          <button
                            onClick={() => handleAdminCancelBooking(b._id)}
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '0.72rem', padding: '0.3rem 0.5rem', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                          >
                            Cancel & Refund
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', background: 'var(--bg-secondary)', padding: '0.75rem', borderRadius: '8px', margin: 0 }}>
                    No upcoming bookings scheduled for this slot. When a driver exits, this slot will automatically turn Vacant!
                  </p>
                )}
              </div>

              <button
                onClick={() => setActiveSlotModal(null)}
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: '0.5rem' }}
              >
                Close
              </button>

            </div>

          </div>
        </div>
      )}

      {/* Register / Edit Gate Modal */}
      {gateModal && (
        <div className="modal-overlay" onClick={() => setGateModal(null)} style={{ zIndex: 1100 }}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '540px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Radio size={18} color="var(--accent-ai)" />
                  <span>{gateModal === 'add' ? 'Register Smart Gate Terminal' : `Edit: ${gateModal.name}`}</span>
                </h3>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)', margin: 0 }}>
                  {gateModal === 'add'
                    ? 'Provisions a new IoT gate kiosk with GPS geofence boundary & security secret.'
                    : `Updating barrier configuration for ${gateModal.gateId}.`}
                </p>
              </div>
              <button
                onClick={() => setGateModal(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveGate} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {gateActionError && (
                <div style={{
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  color: '#ef4444',
                  padding: '0.65rem 0.9rem',
                  borderRadius: '6px',
                  fontSize: '0.825rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem'
                }}>
                  <AlertCircle size={16} />
                  <span>{gateActionError}</span>
                </div>
              )}

              {/* Venue Selection (only editable on Add) */}
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Assigned Parking Facility *
                </label>
                {gateModal === 'add' ? (
                  <select
                    value={gateForm.venueId}
                    onChange={(e) => {
                      const vId = e.target.value;
                      setGateForm(prev => {
                        const ven = effectiveVenues.find(v => v._id === vId);
                        return {
                          ...prev,
                          venueId: vId,
                          latitude: ven?.coordinates?.lat || prev.latitude,
                          longitude: ven?.coordinates?.lng || prev.longitude
                        };
                      });
                    }}
                    required
                    style={{ width: '100%', padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}
                  >
                    <option value="" disabled>Select Parking Facility...</option>
                    {effectiveVenues.map((v) => (
                      <option key={v._id} value={v._id}>
                        {v.name} ({v.city || 'Vidisha'})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    disabled
                    value={gateModal.venueId?.name || (effectiveVenues.find(v => String(v._id) === String(gateModal.venueId))?.name) || 'Current Venue'}
                    style={{ width: '100%', padding: '0.6rem 0.75rem', fontSize: '0.85rem', opacity: 0.7, cursor: 'not-allowed' }}
                  />
                )}
              </div>

              {/* Gate Name */}
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Gate / Barrier Name *
                </label>
                <input
                  type="text"
                  placeholder="e.g. North Boulevard Entry Barrier #1"
                  value={gateForm.name}
                  onChange={(e) => setGateForm(prev => ({ ...prev, name: e.target.value }))}
                  required
                  style={{ width: '100%', padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}
                />
              </div>

              {/* Barrier Type Selection */}
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Barrier Direction & Function *
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <button
                    type="button"
                    onClick={() => setGateForm(prev => ({ ...prev, type: 'entry' }))}
                    style={{
                      padding: '0.65rem 0.75rem',
                      borderRadius: '8px',
                      border: gateForm.type === 'entry' ? '2px solid #22c55e' : '1px solid var(--border-subtle)',
                      background: gateForm.type === 'entry' ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-secondary)',
                      color: gateForm.type === 'entry' ? '#22c55e' : 'var(--text-dim)',
                      fontWeight: 600,
                      fontSize: '0.825rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.4rem',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span>🟢 Entry Barrier</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setGateForm(prev => ({ ...prev, type: 'exit' }))}
                    style={{
                      padding: '0.65rem 0.75rem',
                      borderRadius: '8px',
                      border: gateForm.type === 'exit' ? '2px solid #ef4444' : '1px solid var(--border-subtle)',
                      background: gateForm.type === 'exit' ? 'rgba(239, 68, 68, 0.12)' : 'var(--bg-secondary)',
                      color: gateForm.type === 'exit' ? '#ef4444' : 'var(--text-dim)',
                      fontWeight: 600,
                      fontSize: '0.825rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.4rem',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span>🔴 Exit Barrier</span>
                  </button>
                </div>
              </div>

              {/* GPS Coordinates */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    GPS Terminal Coordinates *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const curVenue = effectiveVenues.find(v => String(v._id) === String(gateForm.venueId));
                      if (curVenue && curVenue.coordinates) {
                        setGateForm(prev => ({
                          ...prev,
                          latitude: curVenue.coordinates.lat || prev.latitude,
                          longitude: curVenue.coordinates.lng || prev.longitude
                        }));
                      }
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--accent-ai)',
                      fontSize: '0.72rem',
                      cursor: 'pointer',
                      padding: 0,
                      textDecoration: 'underline'
                    }}
                  >
                    Use Venue GPS Coordinates
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.2rem' }}>Latitude (-90 to +90)</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="e.g. 23.2332"
                      value={gateForm.latitude}
                      onChange={(e) => setGateForm(prev => ({ ...prev, latitude: e.target.value }))}
                      required
                      style={{ width: '100%', padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}
                    />
                  </div>
                  <div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.2rem' }}>Longitude (-180 to +180)</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="e.g. 77.4334"
                      value={gateForm.longitude}
                      onChange={(e) => setGateForm(prev => ({ ...prev, longitude: e.target.value }))}
                      required
                      style={{ width: '100%', padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}
                    />
                  </div>
                </div>
              </div>

              {/* Geofence Radius */}
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Geofence Radius (Meters) *
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <input
                    type="number"
                    min="10"
                    max="1000"
                    step="1"
                    placeholder="100"
                    value={gateForm.radiusMeters}
                    onChange={(e) => setGateForm(prev => ({ ...prev, radiusMeters: e.target.value }))}
                    required
                    style={{ flex: 1, padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}
                  />
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                    Default: 100m
                  </span>
                </div>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', marginTop: '0.25rem' }}>
                  Driver GPS location must be within this distance from the barrier to unlock.
                </span>
              </div>

              {/* Submit Buttons */}
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', paddingTop: '1rem', borderTop: '1px solid var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setGateModal(null)}
                  disabled={gateActionLoading}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={gateActionLoading}
                  className="btn btn-primary"
                  style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
                >
                  {gateActionLoading ? (
                    <span>Saving...</span>
                  ) : (
                    <span>{gateModal === 'add' ? 'Register & Generate Key' : 'Save Changes'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Secret Credential Reveal Modal */}
      {newlyGeneratedSecret && (
        <div className="modal-overlay" style={{ zIndex: 1200 }}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '520px' }}>
            <div style={{ padding: '1.5rem', textAlign: 'center', borderBottom: '1px solid var(--border-subtle)' }}>
              <div style={{
                width: '54px',
                height: '54px',
                borderRadius: '50%',
                background: 'rgba(245, 158, 11, 0.15)',
                color: '#f59e0b',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '0.75rem'
              }}>
                <Key size={28} />
              </div>
              <h3 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 0.35rem 0' }}>
                {newlyGeneratedSecret.isReset ? 'Gate Credentials Reset' : 'Gate Registered Successfully'}
              </h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', margin: 0 }}>
                Credentials for <strong>{newlyGeneratedSecret.gateName}</strong>
              </p>
            </div>

            <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Critical warning notice */}
              <div style={{
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: '8px',
                padding: '0.85rem',
                color: 'var(--text-main)',
                fontSize: '0.8rem',
                lineHeight: 1.45
              }}>
                <strong style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.25rem' }}>
                  <ShieldAlert size={15} />
                  CRITICAL: Save This Secret Immediately!
                </strong>
                This secret is hashed using bcrypt in the database and <strong>will NEVER be shown again</strong>. It cannot be recovered if lost. Enter these credentials into the physical barrier terminal or kiosk software.
              </div>

              {/* Gate Identifier */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.3rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Gate Identifier (Username)
                </label>
                <div style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '0.6rem 0.75rem',
                  fontFamily: 'monospace',
                  fontSize: '0.95rem',
                  color: 'var(--accent-ai)',
                  fontWeight: 700
                }}>
                  {newlyGeneratedSecret.gateId}
                </div>
              </div>

              {/* Gate Secret Key */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.3rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Gate Secret Key (Password)
                </label>
                <div style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '0.6rem 0.75rem',
                  fontFamily: 'monospace',
                  fontSize: '0.92rem',
                  color: '#22c55e',
                  wordBreak: 'break-all',
                  userSelect: 'all',
                  fontWeight: 600
                }}>
                  {newlyGeneratedSecret.gateSecret}
                </div>
              </div>

              {/* Copy actions */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(newlyGeneratedSecret.gateSecret);
                    setSecretCopied(true);
                    setTimeout(() => setSecretCopied(false), 3000);
                  }}
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', fontSize: '0.8rem' }}
                >
                  <Copy size={14} />
                  <span>{secretCopied ? 'Secret Copied!' : 'Copy Secret Key'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const text = `Gate ID: ${newlyGeneratedSecret.gateId}\nSecret Key: ${newlyGeneratedSecret.gateSecret}\nTerminal: ${newlyGeneratedSecret.gateName}`;
                    navigator.clipboard.writeText(text);
                    setSecretCopied(true);
                    setTimeout(() => setSecretCopied(false), 3000);
                  }}
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', fontSize: '0.8rem' }}
                >
                  <ShieldCheck size={14} />
                  <span>Copy Full Config</span>
                </button>
              </div>

              {/* Acknowledge & Close button */}
              <button
                type="button"
                onClick={() => {
                  setNewlyGeneratedSecret(null);
                  setSecretCopied(false);
                }}
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.75rem', marginTop: '0.5rem', fontWeight: 700 }}
              >
                I Have Saved The Secret Securely (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Digital Receipt Modal */}
      {viewingAdminReceipt && (
        <DigitalReceiptModal
          receipt={viewingAdminReceipt}
          onClose={() => setViewingAdminReceipt(null)}
        />
      )}

    </div>
  );
}
