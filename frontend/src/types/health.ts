export interface ModelStatus {
  configured: boolean;
  status: 'configured' | 'not_configured';
  weights_path: string;
  supported_classes: string[];
  confidence_threshold: number;
  photo_confidence_threshold?: number | null;
  photo_model_status?: 'dedicated' | 'fallback' | 'not_configured' | null;
  message: string;
}

export interface DatabaseStatus {
  configured: boolean;
  dialect: string;
  status: 'ready' | 'not_initialized' | 'error';
  message: string;
}

export interface StorageStatus {
  upload_dir: string;
  upload_dir_exists: boolean;
  models_dir: string;
  models_dir_exists: boolean;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  model: ModelStatus;
  database: DatabaseStatus;
  storage: StorageStatus;
}
