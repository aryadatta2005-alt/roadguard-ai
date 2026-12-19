import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, UploadCloud } from 'lucide-react';
import { CameraCapture } from '../components/inspection/CameraCapture';
import { ImagePreview } from '../components/inspection/ImagePreview';
import { ImageUploadZone } from '../components/inspection/ImageUploadZone';
import { InspectionAnalysisPanel } from '../components/inspection/InspectionAnalysisPanel';
import { UploadStatus } from '../components/inspection/UploadStatus';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { useCamera } from '../hooks/useCamera';
import { useGeolocation } from '../hooks/useGeolocation';
import type { UseHealthCheckResult } from '../hooks/useHealthCheck';
import {
  analyzeInspectionImage,
  DEFAULT_CONFIDENCE_THRESHOLD,
  uploadInspectionImage,
} from '../services/inspectionService';
import type {
  InferenceImgszOption,
  InspectionAnalyzeResponse,
  InspectionUploadResponse,
  PhotoResolutionPreset,
  SelectedImageFile,
} from '../types/inspection';
import { FILE_INPUT_ACCEPT, validateAndPrepareImage } from '../utils/imageValidation';

interface NewInspectionPageProps {
  healthState: UseHealthCheckResult;
}

export function NewInspectionPage({ healthState }: NewInspectionPageProps) {
  const modelConfigured = healthState.health?.model.configured ?? false;
  const standardConfidenceThreshold =
    healthState.health?.model.photo_confidence_threshold ??
    healthState.health?.model.confidence_threshold ??
    DEFAULT_CONFIDENCE_THRESHOLD;
  const navigate = useNavigate();

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const activePreviewUrlRef = useRef<string | null>(null);

  const [selectedImage, setSelectedImage] = useState<SelectedImageFile | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<InspectionUploadResponse | null>(null);

  const [confidenceThreshold, setConfidenceThreshold] = useState<number | null>(
    null
  );
  const [resolutionPreset, setResolutionPreset] =
    useState<PhotoResolutionPreset>('auto');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] =
    useState<InspectionAnalyzeResponse | null>(null);

  const camera = useCamera();
  const geolocation = useGeolocation();
  const {
    captureLocation,
    retryLocation,
    clearLocation,
    cancelPending: cancelPendingLocation,
  } = geolocation;
  const showCameraPanel = camera.status !== 'idle';

  const revokePreviewUrl = useCallback((url: string | null) => {
    if (url) {
      URL.revokeObjectURL(url);
    }
  }, []);

  useEffect(() => {
    activePreviewUrlRef.current = selectedImage?.previewUrl ?? null;
  }, [selectedImage]);

  // Clean up object URLs and any in-flight requests on unmount
  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
      revokePreviewUrl(activePreviewUrlRef.current);
    };
  }, [revokePreviewUrl]);

  const setPreparedImage = useCallback(
    (nextImage: SelectedImageFile) => {
      setSelectedImage((prev) => {
        revokePreviewUrl(prev?.previewUrl ?? null);
        return nextImage;
      });
      setUploadError(null);
      setUploadResult(null);
      setUploadProgress(0);
      setAnalysisError(null);
      setAnalysisResult(null);
    },
    [revokePreviewUrl]
  );

  const handleFileChosen = useCallback(
    async (file: File) => {
      if (isUploading || isAnalyzing) return;
      setUploadError(null);
      clearLocation();
      try {
        const prepared = await validateAndPrepareImage(file, 'upload');
        camera.closeCamera();
        setPreparedImage(prepared);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to validate the selected image file.';
        setUploadError(message);
      }
    },
    [camera, clearLocation, isAnalyzing, isUploading, setPreparedImage]
  );

  const handleCameraCapture = useCallback(
    async (withLocation: boolean) => {
      if (withLocation) {
        // Request GPS right at the user's capture click; do not block photo framing.
        void captureLocation('browser_geolocation');
      } else {
        clearLocation();
      }

      try {
        const captured = await camera.capturePhoto();
        camera.closeCamera();
        setPreparedImage(captured);
      } catch (err) {
        clearLocation();
        setUploadError(
          err instanceof Error ? err.message : 'Failed to capture photo from camera.'
        );
      }
    },
    [camera, captureLocation, clearLocation, setPreparedImage]
  );

  const handleRemoveImage = useCallback(() => {
    if (isUploading || isAnalyzing) return;
    setSelectedImage((prev) => {
      revokePreviewUrl(prev?.previewUrl ?? null);
      return null;
    });
    clearLocation();
    setUploadError(null);
    setUploadResult(null);
    setUploadProgress(0);
    setAnalysisError(null);
    setAnalysisResult(null);
  }, [clearLocation, isAnalyzing, isUploading, revokePreviewUrl]);

  const handleUpload = useCallback(async () => {
    if (!selectedImage || isUploading || uploadResult) return;

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setIsUploading(true);
    setUploadProgress(0);
    setUploadError(null);
    setAnalysisError(null);
    setAnalysisResult(null);

    try {
      const response = await uploadInspectionImage(selectedImage.file, {
        onProgress: (percent) => setUploadProgress(percent),
        signal: controller.signal,
      });
      setUploadProgress(100);
      setUploadResult(response);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setUploadError('Upload was cancelled before completion.');
      } else {
        setUploadError(
          err instanceof Error
            ? err.message
            : 'Unexpected error while uploading image.'
        );
      }
    } finally {
      uploadAbortRef.current = null;
      setIsUploading(false);
    }
  }, [isUploading, selectedImage, uploadResult]);

  const runAnalysisRequest = useCallback(
    async (
      targetUploadId: string,
      opts: {
        confidenceThreshold?: number | null;
        inferenceImgsz?: InferenceImgszOption | null;
      }
    ) => {
      const controller = new AbortController();
      analyzeAbortRef.current = controller;

      setIsAnalyzing(true);
      setAnalysisError(null);

      try {
        const response = await analyzeInspectionImage(targetUploadId, {
          confidenceThreshold: opts.confidenceThreshold,
          inferenceImgsz: opts.inferenceImgsz ?? undefined,
          location: geolocation.location,
          signal: controller.signal,
        });
        setAnalysisResult(response);
        if (response.persisted && response.inspection_id) {
          navigate(`/results/${encodeURIComponent(response.inspection_id)}`, {
            state: { immediateResult: response },
          });
        } else {
          navigate('/results', {
            state: { immediateResult: response },
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setAnalysisError('Analysis request was cancelled.');
        } else {
          setAnalysisError(
            err instanceof Error
              ? err.message
              : 'Unexpected error while running YOLO road damage analysis.'
          );
        }
      } finally {
        analyzeAbortRef.current = null;
        setIsAnalyzing(false);
      }
    },
    [geolocation.location, navigate]
  );

  const handleAnalyze = useCallback(async () => {
    if (!uploadResult || isAnalyzing || analysisResult) return;
    await runAnalysisRequest(uploadResult.upload_id, {
      confidenceThreshold,
      inferenceImgsz: resolutionPreset === 'auto' ? null : resolutionPreset,
    });
  }, [
    analysisResult,
    confidenceThreshold,
    isAnalyzing,
    resolutionPreset,
    runAnalysisRequest,
    uploadResult,
  ]);

  const handleCancelUpload = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);

  const handleCancelAnalysis = useCallback(() => {
    analyzeAbortRef.current?.abort();
  }, []);

  const handleOpenCamera = useCallback(() => {
    if (isUploading || isAnalyzing) return;
    setUploadError(null);
    camera.openCamera();
  }, [camera, isAnalyzing, isUploading]);

  const handleRetakeCamera = useCallback(() => {
    if (isUploading || isAnalyzing || uploadResult) return;
    setSelectedImage((prev) => {
      revokePreviewUrl(prev?.previewUrl ?? null);
      return null;
    });
    clearLocation();
    setUploadError(null);
    camera.openCamera();
  }, [camera, clearLocation, isAnalyzing, isUploading, revokePreviewUrl, uploadResult]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Honest AI readiness card */}
      <Card className="border-amber-500/35">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#f8fafc]">
            AI Model Availability
          </h2>
          <Badge tone={modelConfigured ? 'success' : 'amber'}>
            {modelConfigured ? 'Configured' : 'Model Not Configured'}
          </Badge>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#cbd5e1]">
          {healthState.health?.model.message ||
            'Connect the FastAPI backend to verify live YOLO model readiness.'}
        </p>
      </Card>

      {/* Hidden input used by Replace Image button inside preview */}
      <input
        ref={replaceInputRef}
        type="file"
        accept={FILE_INPUT_ACCEPT}
        className="sr-only"
        aria-label="Replace selected road inspection image"
        disabled={isUploading || isAnalyzing}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            void handleFileChosen(file);
          }
          event.currentTarget.value = '';
        }}
      />

      {/* Initial acquisition panel (hidden while camera is active or an image is selected) */}
      {!showCameraPanel && !selectedImage ? (
        <Card>
          <CardHeader
            title="Acquire Road Surface Image"
            subtitle="Upload an image from your device or open the device camera to capture a live inspection frame"
          />

          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <ImageUploadZone
              onFileSelected={(file) => void handleFileChosen(file)}
              disabled={isUploading || isAnalyzing}
            />

            <div className="flex flex-col justify-between rounded-xl border border-[#2b3240] bg-[#12151b] p-6">
              <div>
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#3d4659] bg-[#1d222b] text-amber-300">
                  <Camera className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="text-sm font-semibold text-[#f8fafc]">
                  Capture Using Camera
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#94a3b8]">
                  Camera permission is requested only when you click Open Camera.
                  Mobile devices prefer the rear road-facing camera automatically.
                </p>
              </div>

              <div className="mt-5">
                <Button
                  variant="primary"
                  onClick={handleOpenCamera}
                  disabled={isUploading || isAnalyzing}
                  className="w-full"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Open Camera
                </Button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 text-xs text-[#94a3b8]">
            <UploadCloud className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              Camera captures and file selections remain local in your browser until you explicitly click Upload Image.
            </span>
          </div>
        </Card>
      ) : null}

      {/* Active browser camera view */}
      {showCameraPanel ? (
        <CameraCapture
          videoRef={camera.videoRef}
          status={camera.status}
          facingMode={camera.facingMode}
          canSwitchCamera={camera.canSwitchCamera}
          error={camera.error}
          onCapture={() => void handleCameraCapture(true)}
          onCaptureWithoutLocation={() => void handleCameraCapture(false)}
          onRetry={handleOpenCamera}
          onSwitchCamera={camera.switchCamera}
          onClose={camera.closeCamera}
        />
      ) : null}

      {/* Selected image preview & upload trigger */}
      {selectedImage && !uploadResult ? (
        <ImagePreview
          image={selectedImage}
          isUploading={isUploading}
          isUploaded={Boolean(uploadResult)}
          locationStatus={geolocation.status}
          location={geolocation.location}
          locationError={geolocation.errorMessage}
          isLowAccuracy={geolocation.isLowAccuracy}
          onCaptureCurrentLocation={() =>
            void captureLocation(
              selectedImage.source === 'camera'
                ? 'browser_geolocation'
                : 'upload_geolocation'
            )
          }
          onRetryLocation={() => void retryLocation()}
          onClearLocation={clearLocation}
          onCancelPendingLocation={cancelPendingLocation}
          onUpload={() => void handleUpload()}
          onReplaceFile={() => replaceInputRef.current?.click()}
          onRetakeCamera={
            selectedImage.source === 'camera' ? handleRetakeCamera : undefined
          }
          onRemove={handleRemoveImage}
        />
      ) : null}

      {/* Upload progress, error, and pre-analysis confirmation */}
      {!analysisResult ? (
        <UploadStatus
          isUploading={isUploading}
          progress={uploadProgress}
          error={uploadError}
          result={uploadResult}
          previewUrl={selectedImage?.previewUrl ?? null}
          location={geolocation.location}
          modelConfigured={modelConfigured}
          confidenceThreshold={confidenceThreshold}
          standardConfidenceThreshold={standardConfidenceThreshold}
          resolutionPreset={resolutionPreset}
          isAnalyzing={isAnalyzing}
          analysisError={analysisError}
          onConfidenceThresholdChange={setConfidenceThreshold}
          onResolutionPresetChange={setResolutionPreset}
          onCancelUpload={handleCancelUpload}
          onAnalyze={() => void handleAnalyze()}
          onCancelAnalysis={handleCancelAnalysis}
          onResetForNew={handleRemoveImage}
        />
      ) : null}

      {/* Real Phase 3 YOLOv8 analysis results */}
      {analysisResult ? (
        <InspectionAnalysisPanel
          result={analysisResult}
          isReanalyzing={isAnalyzing}
          reanalyzeError={analysisError}
          onReanalyze={(opts) => {
            void runAnalysisRequest(analysisResult.upload_id, opts);
          }}
          onResetForNew={handleRemoveImage}
        />
      ) : null}
    </div>
  );
}
