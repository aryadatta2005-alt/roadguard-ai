import { useRef, useState } from 'react';
import { FileImage, UploadCloud } from 'lucide-react';
import { FILE_INPUT_ACCEPT } from '../../utils/imageValidation';
import { Button } from '../ui/Button';

interface ImageUploadZoneProps {
  onFileSelected: (file: File) => void;
  disabled?: boolean;
}

export function ImageUploadZone({
  onFileSelected,
  disabled = false,
}: ImageUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const openFilePicker = () => {
    if (disabled) return;
    inputRef.current?.click();
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled) return;
    onFileSelected(files[0]);
  };

  return (
    <div
      onDragEnter={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (disabled) return;
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dragDepthRef.current = 0;
        setIsDragging(false);
        handleFiles(event.dataTransfer.files);
      }}
      className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors sm:p-8 ${
        isDragging
          ? 'border-amber-400 bg-amber-500/12'
          : 'border-[#3d4659] bg-[#12151b] hover:border-amber-500/60'
      } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={FILE_INPUT_ACCEPT}
        className="sr-only"
        aria-label="Select road inspection image file"
        disabled={disabled}
        onChange={(event) => {
          handleFiles(event.target.files);
          // Reset input so re-selecting the exact same file after removal still fires onChange
          event.currentTarget.value = '';
        }}
      />

      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
        {isDragging ? (
          <FileImage className="h-6 w-6" aria-hidden="true" />
        ) : (
          <UploadCloud className="h-6 w-6" aria-hidden="true" />
        )}
      </div>

      <h3 className="text-sm font-semibold text-[#f8fafc]">
        {isDragging ? 'Drop road image here' : 'Drag and drop road image'}
      </h3>
      <p className="mt-1 text-xs text-[#94a3b8]">
        Supported formats: <strong className="text-[#cbd5e1]">JPG, JPEG, PNG, WEBP</strong> · Max size:{' '}
        <strong className="text-[#cbd5e1]">10 MB</strong>
      </p>

      <div className="mt-4">
        <Button
          variant="secondary"
          onClick={openFilePicker}
          disabled={disabled}
        >
          Browse Device Files
        </Button>
      </div>
    </div>
  );
}
