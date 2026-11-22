'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { WifiOff, Wifi } from 'lucide-react';

function subscribeOnline(callback) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getOnlineSnapshot() {
  return navigator.onLine;
}

function getServerSnapshot() {
  return true;
}

/**
 * Minimal corner toast for connectivity status only:
 *  - "No internet connection" while offline
 *  - brief "Back online" flash on reconnect
 */
export default function NetworkStatusToast() {
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getServerSnapshot);
  const [showReconnected, setShowReconnected] = useState(false);

  useEffect(() => {
    let reconnectTimer = null;

    const handleOffline = () => {
      clearTimeout(reconnectTimer);
      setShowReconnected(false);
    };
    const handleOnline = () => {
      setShowReconnected(true);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => setShowReconnected(false), 2500);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      clearTimeout(reconnectTimer);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[300] flex flex-col items-end gap-2">
      <AnimatePresence>
        {!online && (
          <motion.div
            key="offline"
            initial={{ opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.95 }}
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-amber-500/30 bg-[#0d0a09]/95 px-4 py-2.5 text-xs font-semibold text-amber-300 shadow-lg backdrop-blur-sm"
          >
            <WifiOff size={14} />
            <span>No internet connection</span>
          </motion.div>
        )}
        {online && showReconnected && (
          <motion.div
            key="reconnected"
            initial={{ opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.95 }}
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-orange-500/30 bg-[#0d0a09]/95 px-4 py-2.5 text-xs font-semibold text-amber-300 shadow-lg backdrop-blur-sm"
          >
            <Wifi size={14} />
            <span>Back online</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
