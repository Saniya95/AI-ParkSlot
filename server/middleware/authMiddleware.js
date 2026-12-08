import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Gate from '../models/Gate.js';

export const getJwtSecret = () => process.env.JWT_SECRET || 'aiparkslot_secret_key';
export const getGateJwtSecret = () => process.env.GATE_JWT_SECRET || 'aiparkslot_gate_secret_key_2026';

export const requireAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Authentication required. Please log in.' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret());
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'User account not found.' });
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Session expired or invalid token. Please log in again.' });
  }
};

export const requireAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Admin authentication required.' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret());
    const user = await User.findById(decoded.id).select('-password');

    if (!user || user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied. Administrator privileges required.' });
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired admin session.' });
  }
};

export const requireStaff = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Staff authentication required.' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret());
    const user = await User.findById(decoded.id).select('-password');

    if (!user || (user.role !== 'admin' && user.role !== 'attendant')) {
      return res.status(403).json({ success: false, message: 'Access denied. Staff or Administrator privileges required.' });
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired staff session.' });
  }
};

export const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, getJwtSecret());
      const user = await User.findById(decoded.id).select('-password');
      if (user) {
        req.user = user;
      }
    }
  } catch (e) {
    // Continue unauthenticated
  }
  next();
};

export const requireGate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Gate authentication token required.' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getGateJwtSecret());

    if (decoded.tokenType !== 'gate_token') {
      return res.status(403).json({ success: false, message: 'Invalid token type. Gate authorization token required.' });
    }

    const gate = await Gate.findById(decoded.gateDbId);
    if (!gate) {
      return res.status(401).json({ success: false, message: 'Gate terminal not found.' });
    }

    if (!gate.isActive) {
      return res.status(403).json({ success: false, message: 'This gate terminal is currently deactivated.' });
    }

    req.gate = gate;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired gate session token.' });
  }
};

