import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div className="fixed top-0 left-0 right-0 z-50 bg-amber-600 text-white text-xs font-semibold px-4 py-1.5 flex items-center justify-center gap-2 shadow-md">
      <WifiOff className="w-3.5 h-3.5 animate-pulse" />
      <span>Modalità Offline: I dati salvati localmente rimangono accessibili fino al ripristino della connessione.</span>
    </div>
  );
};

export default OfflineIndicator;
