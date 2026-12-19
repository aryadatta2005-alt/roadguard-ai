"""Computer Vision road damage detection service using Ultralytics YOLO.

Loads and caches trained YOLO weights once per process (keyed by weights path
and mtime) and validates the 4-class RoadGuard AI taxonomy. Severity scoring
remains strictly separate in severity_service.py (Phase 4).
"""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Literal, Optional, Tuple

from app.core.config import Settings
from app.schemas.health import ModelStatus
from app.schemas.inspection import DamageClassName, DetectionItem

logger = logging.getLogger("roadguard.detection")

SUPPORTED_DAMAGE_CLASSES: List[DamageClassName] = [
    "longitudinal_crack",
    "transverse_crack",
    "alligator_crack",
    "pothole",
]

# BGR colors matching RoadGuard AI visual taxonomy
CLASS_BGR_COLORS: Dict[int, Tuple[int, int, int]] = {
    0: (248, 189, 56),   # longitudinal_crack (Sky Cyan)
    1: (11, 158, 245),   # transverse_crack (Amber)
    2: (133, 113, 251),  # alligator_crack (Coral Rose)
    3: (68, 68, 239),    # pothole (Red)
}


class ModelNotConfiguredError(RuntimeError):
    """Raised when YOLO model weights are absent on disk."""


class ModelLoadError(RuntimeError):
    """Raised when model weights fail to load or fail class validation."""


class InferenceExecutionError(RuntimeError):
    """Raised when image decoding, YOLO prediction, or annotation write fails."""


class InferenceBusyError(RuntimeError):
    """Raised when the inference lock cannot be acquired within the configured timeout."""


@dataclass(frozen=True)
class InferenceResult:
    """Raw Computer Vision output from a single YOLO inference run."""

    model_weights: str
    confidence_threshold: float
    image_width: int
    image_height: int
    detections: List[DetectionItem]
    class_counts: Dict[DamageClassName, int]
    inference_time_ms: float
    subthreshold_candidates: List[DetectionItem] = field(default_factory=list)
    inference_imgsz: Optional[int] = None


_MODEL_LOCK = threading.Lock()
_INFERENCE_LOCK = threading.Lock()
_MODEL_CACHE: Dict[Tuple[str, int], Any] = {}


def _normalize_model_names(raw_names: Any) -> Dict[int, str]:
    """Normalize Ultralytics model.names (dict or sequence) into {int: str}."""
    if isinstance(raw_names, dict):
        return {int(k): str(v).strip() for k, v in raw_names.items()}
    if isinstance(raw_names, (list, tuple)):
        return {idx: str(name).strip() for idx, name in enumerate(raw_names)}
    logger.error("Loaded YOLO model did not expose readable class names (type=%s).", type(raw_names).__name__)
    raise ModelLoadError("Loaded AI model metadata could not be validated.")


def _validate_model_classes(model: Any) -> None:
    """Ensure loaded YOLO model matches the exact 4 RoadGuard AI target classes."""
    names_map = _normalize_model_names(getattr(model, "names", None))
    expected_map = {idx: name for idx, name in enumerate(SUPPORTED_DAMAGE_CLASSES)}
    if names_map != expected_map:
        logger.error(
            "YOLO model class mapping mismatch. expected=%s actual=%s",
            expected_map,
            names_map,
        )
        raise ModelLoadError(
            "Loaded AI model does not match the supported road damage classes."
        )


def _get_or_load_yolo_model(weights_path: Path) -> Any:
    """Load YOLO weights once per (resolved_path, mtime_ns) and reuse across requests."""
    if not weights_path.is_file():
        logger.warning("YOLO model weights file not found at %s", weights_path)
        raise ModelNotConfiguredError(
            "AI detection model is not configured. Model weights are unavailable."
        )

    resolved_str = str(weights_path.resolve())
    mtime_ns = weights_path.stat().st_mtime_ns
    target_key = (resolved_str, mtime_ns)

    with _MODEL_LOCK:
        cached = _MODEL_CACHE.get(target_key)
        if cached is not None:
            return cached

        try:
            from ultralytics import YOLO
        except ImportError as exc:
            logger.exception("Ultralytics runtime import failed.")
            raise ModelLoadError(
                "AI model runtime is unavailable on the server."
            ) from exc

        try:
            loaded_model = YOLO(resolved_str)
            _validate_model_classes(loaded_model)
        except ModelLoadError:
            raise
        except Exception as exc:
            logger.exception("Failed to load YOLO weights from %s", weights_path)
            raise ModelLoadError("Failed to load the AI detection model.") from exc

        _MODEL_CACHE[target_key] = loaded_model
        return loaded_model


def clear_cached_model() -> None:
    """Reset cached YOLO model references (intended for testing)."""
    with _MODEL_LOCK:
        _MODEL_CACHE.clear()


def _draw_detection_box(
    cv2_module: Any,
    annotated: Any,
    det: DetectionItem,
    *,
    img_w: int,
    img_h: int,
    is_candidate: bool = False,
) -> None:
    """Draw a single confirmed or candidate detection bounding box onto annotated image."""
    x1, y1, x2, y2 = (int(round(v)) for v in det.bbox_xyxy)
    x1 = max(0, min(x1, img_w - 1))
    y1 = max(0, min(y1, img_h - 1))
    x2 = max(0, min(x2, img_w - 1))
    y2 = max(0, min(y2, img_h - 1))

    color = (11, 158, 245) if is_candidate else CLASS_BGR_COLORS.get(det.class_id, (0, 200, 255))
    cv2_module.rectangle(annotated, (x1, y1), (x2, y2), (15, 17, 21), thickness=4 if not is_candidate else 3)
    cv2_module.rectangle(annotated, (x1, y1), (x2, y2), color, thickness=2 if not is_candidate else 1)

    prefix = "[CANDIDATE] " if is_candidate else ""
    label = f"{prefix}{det.class_name} {det.confidence * 100:.1f}%"
    font = cv2_module.FONT_HERSHEY_SIMPLEX
    font_scale = 0.55
    thickness = 1
    (tw, th), baseline = cv2_module.getTextSize(label, font, font_scale, thickness)

    tag_w = tw + 10
    tag_h = th + baseline + 8
    tag_x = max(0, min(x1, img_w - tag_w))
    tag_y = y1 - tag_h if y1 - tag_h >= 0 else min(y1 + 2, max(0, img_h - tag_h))

    cv2_module.rectangle(
        annotated,
        (tag_x, tag_y),
        (tag_x + tag_w, tag_y + tag_h),
        color,
        thickness=-1,
    )
    text_color = (248, 250, 252) if (det.class_id == 3 and not is_candidate) else (15, 17, 21)
    cv2_module.putText(
        annotated,
        label,
        (tag_x + 5, tag_y + th + 4),
        font,
        font_scale,
        text_color,
        thickness,
        cv2_module.LINE_AA,
    )


def _render_annotations(
    cv2_module: Any,
    image: Any,
    detections: List[DetectionItem],
    output_path: Path,
    subthreshold_candidates: Optional[List[DetectionItem]] = None,
) -> None:
    """Draw bounding boxes and confidence labels onto a copy of the road image."""
    annotated = image.copy()
    img_h, img_w = annotated.shape[:2]

    for det in detections:
        _draw_detection_box(
            cv2_module,
            annotated,
            det,
            img_w=img_w,
            img_h=img_h,
            is_candidate=False,
        )

    if not detections and subthreshold_candidates:
        for cand in subthreshold_candidates:
            _draw_detection_box(
                cv2_module,
                annotated,
                cand,
                img_w=img_w,
                img_h=img_h,
                is_candidate=True,
            )

    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        ok = cv2_module.imwrite(str(output_path), annotated)
    except OSError as exc:
        logger.exception("Error writing annotated image to %s", output_path)
        raise InferenceExecutionError("Failed to generate annotated inspection image.") from exc

    if not ok:
        logger.error("Failed to write annotated image to %s", output_path)
        raise InferenceExecutionError("Failed to generate annotated inspection image.")


class DetectionService:
    """Interface for YOLO-based road damage inference and status reporting."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def _resolve_photo_model_target(
        self,
    ) -> Tuple[Path, float, Literal["dedicated", "fallback", "not_configured"]]:
        """Resolve Photo Inspection weights and calibrated threshold with graceful fallback."""
        explicit_photo_path = self._settings.model_photo_weights_path
        candidate_photo_path = (
            explicit_photo_path
            if explicit_photo_path is not None
            else self._settings.models_dir / "roadguard_yolo_photo.pt"
        )
        if candidate_photo_path.is_file():
            return (
                candidate_photo_path,
                float(self._settings.model_photo_confidence_threshold),
                "dedicated",
            )
        if explicit_photo_path is not None:
            logger.warning(
                "Configured MODEL_PHOTO_WEIGHTS_PATH (%s) is absent; falling back to primary weights.",
                explicit_photo_path,
            )
        fallback_path = self._settings.model_weights_path
        status: Literal["fallback", "not_configured"] = (
            "fallback" if fallback_path.is_file() else "not_configured"
        )
        return fallback_path, float(self._settings.model_confidence_threshold), status

    def get_model_status(self) -> ModelStatus:
        """Lightweight filesystem readiness check (never loads model weights)."""
        weights_path = self._settings.model_weights_path
        weights_exist = weights_path.is_file()
        is_production = self._settings.is_production
        _photo_path, photo_conf, photo_status = self._resolve_photo_model_target()

        if not weights_exist and photo_status == "not_configured":
            return ModelStatus(
                configured=False,
                status="not_configured",
                weights_path="not_configured" if is_production else str(weights_path),
                supported_classes=list(SUPPORTED_DAMAGE_CLASSES),
                confidence_threshold=self._settings.model_confidence_threshold,
                photo_confidence_threshold=round(photo_conf, 4),
                photo_model_status=photo_status,
                message=(
                    "Model weights are not configured. Inference is disabled."
                    if is_production
                    else (
                        "Model not configured. Trained YOLO weights were not found at "
                        f"{weights_path}. Inference is disabled until weights are provided."
                    )
                ),
            )

        return ModelStatus(
            configured=True,
            status="configured",
            weights_path="configured" if is_production else str(weights_path),
            supported_classes=list(SUPPORTED_DAMAGE_CLASSES),
            confidence_threshold=self._settings.model_confidence_threshold,
            photo_confidence_threshold=round(photo_conf, 4),
            photo_model_status=photo_status,
            message=(
                "Model weights configured and ready for inference."
                if is_production
                else "Model weights file detected and ready for inference."
            ),
        )

    def _resolve_photo_imgsz(
        self,
        *,
        img_w: int,
        img_h: int,
        requested_imgsz: Optional[int] = None,
    ) -> int:
        """Select inference resolution for static Photo Inspections while keeping compact images at base size."""
        if requested_imgsz is not None:
            return int(requested_imgsz)
        if (
            self._settings.model_photo_adaptive_imgsz > self._settings.model_inference_imgsz
            and max(img_w, img_h) >= self._settings.model_photo_highres_min_dim
        ):
            return int(self._settings.model_photo_adaptive_imgsz)
        return int(self._settings.model_inference_imgsz)

    def _predict_image(
        self,
        *,
        image: Any,
        confidence_threshold: Optional[float] = None,
        default_confidence_threshold: Optional[float] = None,
        weights_path: Optional[Path] = None,
        inference_imgsz: Optional[int] = None,
        source_mode: str = "photo",
    ) -> Tuple[List[DetectionItem], Dict[DamageClassName, int], float, float, List[DetectionItem], int]:
        """Run cached YOLO prediction on an in-memory OpenCV BGR ndarray with candidate tracking."""
        resolved_weights = weights_path or self._settings.model_weights_path
        model = _get_or_load_yolo_model(resolved_weights)
        img_h, img_w = image.shape[:2]
        fallback_conf = (
            default_confidence_threshold
            if default_confidence_threshold is not None
            else self._settings.model_confidence_threshold
        )
        conf = (
            confidence_threshold
            if confidence_threshold is not None
            else fallback_conf
        )
        candidate_floor = min(
            conf,
            max(0.05, float(self._settings.model_candidate_confidence_threshold)),
        )
        effective_imgsz = int(inference_imgsz or self._settings.model_inference_imgsz)

        lock_timeout = (
            float(self._settings.drive_inference_lock_timeout_seconds)
            if source_mode == "drive"
            else float(self._settings.inference_lock_timeout_seconds)
        )
        start = time.perf_counter()
        acquired = _INFERENCE_LOCK.acquire(timeout=max(0.1, lock_timeout))
        if not acquired:
            logger.warning(
                "Inference lock timeout (mode=%s timeout=%.2fs).",
                source_mode,
                lock_timeout,
            )
            raise InferenceBusyError(
                "AI inference engine is currently busy. Please retry briefly."
            )
        try:
            try:
                results = model.predict(
                    source=image,
                    conf=candidate_floor,
                    iou=self._settings.model_iou_threshold,
                    imgsz=effective_imgsz,
                    verbose=False,
                )
            finally:
                _INFERENCE_LOCK.release()
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

            detections: List[DetectionItem] = []
            subthreshold_candidates: List[DetectionItem] = []
            unexpected_class_ids: List[int] = []
            class_counts: Dict[DamageClassName, int] = {
                cls_name: 0 for cls_name in SUPPORTED_DAMAGE_CLASSES
            }

            if results:
                result0 = results[0]
                boxes = getattr(result0, "boxes", None)
                if boxes is not None and len(boxes) > 0:
                    xyxy_list = boxes.xyxy.tolist()
                    xywhn_list = boxes.xywhn.tolist()
                    conf_list = boxes.conf.tolist()
                    cls_list = boxes.cls.tolist()

                    for raw_xyxy, raw_xywhn, raw_conf, raw_cls in zip(
                        xyxy_list, xywhn_list, conf_list, cls_list
                    ):
                        cid = int(raw_cls)
                        if cid < 0 or cid >= len(SUPPORTED_DAMAGE_CLASSES):
                            unexpected_class_ids.append(cid)
                            continue
                        cls_name = SUPPORTED_DAMAGE_CLASSES[cid]
                        score = max(0.0, min(1.0, float(raw_conf)))
                        clamped_xyxy = [
                            round(max(0.0, min(float(raw_xyxy[0]), float(img_w))), 2),
                            round(max(0.0, min(float(raw_xyxy[1]), float(img_h))), 2),
                            round(max(0.0, min(float(raw_xyxy[2]), float(img_w))), 2),
                            round(max(0.0, min(float(raw_xyxy[3]), float(img_h))), 2),
                        ]
                        norm_xywh = [
                            round(max(0.0, min(float(v), 1.0)), 6) for v in raw_xywhn
                        ]

                        item = DetectionItem(
                            class_id=cid,
                            class_name=cls_name,
                            confidence=score,
                            bbox_xyxy=clamped_xyxy,
                            bbox_normalized=norm_xywh,
                        )
                        if score >= conf:
                            detections.append(item)
                            class_counts[cls_name] += 1
                        else:
                            subthreshold_candidates.append(item)

            subthreshold_candidates.sort(key=lambda d: d.confidence, reverse=True)
            subthreshold_candidates = subthreshold_candidates[:10]

            if unexpected_class_ids:
                logger.warning(
                    "Ignored %d YOLO detections with unexpected class IDs: %s",
                    len(unexpected_class_ids),
                    unexpected_class_ids,
                )

            if source_mode == "photo" or detections or subthreshold_candidates:
                det_summary = [
                    f"{d.class_name}@{d.confidence:.3f}(area={d.bbox_normalized[2]*d.bbox_normalized[3]:.3f})"
                    for d in detections[:8]
                ]
                cand_summary = [
                    f"{c.class_name}@{c.confidence:.3f}(area={c.bbox_normalized[2]*c.bbox_normalized[3]:.3f})"
                    for c in subthreshold_candidates[:5]
                ]
                logger.info(
                    "YOLO inference mode=%s weights=%s image=%dx%d imgsz=%d conf=%.2f floor=%.2f time_ms=%.1f "
                    "accepted=%d %s subthreshold=%d %s",
                    source_mode,
                    self._settings.model_weights_path.name,
                    img_w,
                    img_h,
                    effective_imgsz,
                    conf,
                    candidate_floor,
                    elapsed_ms,
                    len(detections),
                    det_summary,
                    len(subthreshold_candidates),
                    cand_summary,
                )
        except (ModelNotConfiguredError, ModelLoadError, InferenceExecutionError):
            raise
        except Exception as exc:
            logger.exception("YOLO prediction failed (%s)", type(exc).__name__)
            raise InferenceExecutionError(
                "AI model inference failed while processing the image."
            ) from exc

        return detections, class_counts, conf, elapsed_ms, subthreshold_candidates, effective_imgsz

    def run_inference(
        self,
        *,
        image_path: Path,
        annotated_output_path: Path,
        confidence_threshold: Optional[float] = None,
        inference_imgsz: Optional[int] = None,
    ) -> InferenceResult:
        """Run cached YOLO inference on a stored image and write annotated output."""
        try:
            import cv2
        except ImportError as exc:
            logger.exception("OpenCV runtime is unavailable.")
            raise InferenceExecutionError(
                "Image processing runtime is unavailable on the server."
            ) from exc

        try:
            image = cv2.imread(str(image_path))
        except Exception as exc:
            logger.exception("Failed reading image file %s", image_path)
            raise InferenceExecutionError(
                "Unable to read the uploaded image for AI inference."
            ) from exc
        if image is None:
            logger.warning("cv2.imread returned None for %s", image_path)
            raise InferenceExecutionError(
                "Unable to read the uploaded image for AI inference."
            )

        img_h, img_w = image.shape[:2]
        resolved_imgsz = self._resolve_photo_imgsz(
            img_w=img_w,
            img_h=img_h,
            requested_imgsz=inference_imgsz,
        )
        photo_weights_path, photo_default_conf, _photo_status = self._resolve_photo_model_target()
        detections, class_counts, conf, elapsed_ms, subthreshold_candidates, effective_imgsz = (
            self._predict_image(
                image=image,
                confidence_threshold=confidence_threshold,
                default_confidence_threshold=photo_default_conf,
                weights_path=photo_weights_path,
                inference_imgsz=resolved_imgsz,
                source_mode="photo",
            )
        )
        _render_annotations(
            cv2,
            image,
            detections,
            annotated_output_path,
            subthreshold_candidates=subthreshold_candidates,
        )

        return InferenceResult(
            model_weights=photo_weights_path.name,
            confidence_threshold=conf,
            image_width=img_w,
            image_height=img_h,
            detections=detections,
            class_counts=class_counts,
            inference_time_ms=elapsed_ms,
            subthreshold_candidates=subthreshold_candidates,
            inference_imgsz=effective_imgsz,
        )

    def run_inference_on_bytes(
        self,
        *,
        image_bytes: bytes,
        confidence_threshold: Optional[float] = None,
    ) -> InferenceResult:
        """Run cached YOLO inference on an in-memory encoded image without writing files."""
        try:
            import cv2
            import numpy as np
        except ImportError as exc:
            logger.exception("OpenCV/NumPy runtime is unavailable.")
            raise InferenceExecutionError(
                "Image processing runtime is unavailable on the server."
            ) from exc

        try:
            arr = np.frombuffer(image_bytes, dtype=np.uint8)
            image = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        except Exception as exc:
            logger.exception("Failed decoding live camera frame bytes.")
            raise InferenceExecutionError(
                "Unable to decode live camera frame."
            ) from exc
        if image is None:
            logger.warning("cv2.imdecode returned None for live camera frame.")
            raise InferenceExecutionError("Unable to decode live camera frame.")

        img_h, img_w = image.shape[:2]
        detections, class_counts, conf, elapsed_ms, subthreshold_candidates, effective_imgsz = (
            self._predict_image(
                image=image,
                confidence_threshold=confidence_threshold,
                inference_imgsz=self._settings.model_inference_imgsz,
                source_mode="drive",
            )
        )

        return InferenceResult(
            model_weights=self._settings.model_weights_path.name,
            confidence_threshold=conf,
            image_width=img_w,
            image_height=img_h,
            detections=detections,
            class_counts=class_counts,
            inference_time_ms=elapsed_ms,
            subthreshold_candidates=subthreshold_candidates,
            inference_imgsz=effective_imgsz,
        )
