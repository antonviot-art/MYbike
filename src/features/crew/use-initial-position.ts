import { useEffect, useState } from 'react';

export type InitialPosition = { lat: number; lng: number; accuracy: number };

export function useInitialPosition() {
  const [position, setPosition] = useState<InitialPosition>();
  useEffect(() => {
    let active = true;
    function locate() {
      if (document.hidden) return;
      navigator.geolocation?.getCurrentPosition(({ coords }) => {
        if (active) setPosition({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
      }, () => {}, { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 });
    }
    locate();
    document.addEventListener('visibilitychange', locate);
    window.addEventListener('pageshow', locate);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', locate);
      window.removeEventListener('pageshow', locate);
    };
  }, []);
  return position;
}
