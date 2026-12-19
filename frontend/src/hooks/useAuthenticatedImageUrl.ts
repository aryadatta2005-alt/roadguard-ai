import { useEffect, useState } from 'react';
import { apiFetchProtectedBlobUrl } from '../services/apiClient';

interface AuthenticatedImageState {
  src: string | null;
  loading: boolean;
  error: boolean;
}

export function useAuthenticatedImageUrl(path: string | null | undefined): AuthenticatedImageState {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path));
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    if (!path) {
      setSrc(null);
      setLoading(false);
      setError(false);
      return;
    }

    const controller = new AbortController();
    let activeObjectUrl: string | null = null;
    setLoading(true);
    setError(false);

    apiFetchProtectedBlobUrl(path, controller.signal)
      .then((objectUrl) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        activeObjectUrl = objectUrl;
        setSrc(objectUrl);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setSrc(null);
        setError(true);
        setLoading(false);
      });

    return () => {
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [path]);

  return { src, loading, error };
}
