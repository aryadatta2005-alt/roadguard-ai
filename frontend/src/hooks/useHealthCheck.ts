import { useCallback, useEffect, useState } from 'react';
import { fetchHealthStatus } from '../services/healthService';
import type { HealthResponse } from '../types/health';

export interface UseHealthCheckResult {
  health: HealthResponse | null;
  loading: boolean;
  error: string | null;
  lastCheckedAt: Date | null;
  refresh: () => void;
}

export function useHealthCheck(): UseHealthCheckResult {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [trigger, setTrigger] = useState(0);

  const refresh = useCallback(() => {
    setTrigger((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchHealthStatus(controller.signal)
      .then((data) => {
        setHealth(data);
        setLastCheckedAt(new Date());
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to reach RoadGuard AI backend API';
        setError(message);
        setHealth(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [trigger]);

  return { health, loading, error, lastCheckedAt, refresh };
}
