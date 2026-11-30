"use client";

import { useState, useRef, useEffect, useCallback } from 'react';
import Webcam from 'react-webcam';
import { X, CheckCircle2, AlertCircle, Camera, Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useModalBehavior } from '@/hooks';

interface FaceRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  studentId: string;
  studentName: string;
  onSuccess: () => void;
  isSelfEnrollment?: boolean;
}

type ScanStatus = 'idle' | 'scanning' | 'processing' | 'success' | 'error';

const INSTRUCTIONS = [
  "Look straight at the camera",
  "Turn your head slightly to the right",
  "Turn your head slightly to the left",
  "Tilt your head slightly up",
  "Tilt your head slightly down",
];

// Resize and compress base64 data URL to optimized Blob (Crisp 960px @ 0.90 quality, ~60KB per frame)
const fallbackDataURLtoBlob = (dataurl: string): Blob => {
  const arr = dataurl.split(',');
  const mimeMatch = arr[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
};

const compressImage = async (dataurl: string, maxWidth = 960, maxHeight = 960, quality = 0.90): Promise<Blob> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let width = img.width;
      let height = img.height;
      if (width > height) {
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
      } else {
        if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
      }

      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          resolve(fallbackDataURLtoBlob(dataurl));
        }
      }, "image/jpeg", quality);
    };
    img.onerror = () => {
      resolve(fallbackDataURLtoBlob(dataurl));
    };
    img.src = dataurl;
  });
};

export function FaceRegistrationModal({ isOpen, onClose, studentId, studentName, onSuccess, isSelfEnrollment }: FaceRegistrationModalProps) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';
  const isAdmin = user?.role === 'Admin';
  const isStudent = user?.role === 'Student' || Boolean(isSelfEnrollment);
  const canEnroll = isSuperAdmin || isAdmin || isStudent;

  const [status, setStatus] = useState<ScanStatus>('idle');
  const [instructionIndex, setInstructionIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [hasCameraSupport, setHasCameraSupport] = useState<boolean>(true);
  
  const webcamRef = useRef<Webcam>(null);
  const framesRef = useRef<string[]>([]);
  const modalRef = useRef<HTMLDivElement>(null);

  useModalBehavior({
    isOpen,
    onClose,
    modalRef,
    disableEscape: status === 'scanning' || status === 'processing',
  });

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => {
        setStatus('idle');
        setInstructionIndex(0);
        setProgress(0);
        setErrorMessage("");
        setCountdown(null);
        setConsentConfirmed(false);
        if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
          const supported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
          setHasCameraSupport(supported);
        }
      });
      framesRef.current = [];
    }
  }, [isOpen]);

  const startScanning = () => {
    if (!canEnroll) {
      setStatus('error');
      setErrorMessage("Access Denied: You are not authorized to register Face ID biometrics.");
      return;
    }
    if (!consentConfirmed) {
      setStatus('error');
      setErrorMessage("Biometric consent is mandatory under the DPDP Act 2023. Please check the affirmative consent box.");
      return;
    }
    setStatus('scanning');
    setInstructionIndex(0);
    setProgress(0);
    framesRef.current = [];
    setCountdown(3);
  };

  const processFrames = useCallback(async () => {
    setStatus('processing');
    
    try {
      const formData = new FormData();
      
      for (let i = 0; i < framesRef.current.length; i++) {
        const frameBase64 = framesRef.current[i];
        const blob = await compressImage(frameBase64, 640, 640, 0.85);
        formData.append('files', blob, `frame_${i}.jpg`);
      }

      // Explicit Affirmative Biometric Consent (DPDP Act 2023)
      formData.append('consent_granted', 'true');
      formData.append('consent_version', 'v1.0-dpdp');
      formData.append('actor', isStudent ? `Student (${studentName})` : (user?.name || user?.username || (isSuperAdmin ? 'Super Admin' : 'Admin')));

      // Use dedicated student self-enrollment endpoint if role is Student, else admin burst endpoint
      const targetApi = isStudent
        ? '/api/student/self-enroll-face'
        : `/api/enroll-face-burst/${studentId}`;

      let response: Response | null = null;
      try {
        response = await fetch(targetApi, {
          method: 'POST',
          body: formData,
        });
      } catch (proxyErr) {
        console.warn('Same-origin API fetch failed:', proxyErr);
      }

      if (!response) {
        throw new Error("Unable to connect to AI vision engine. Please ensure the backend server is running.");
      }

      if (!response.ok) {
        let errorDetail = 'Failed to process facial data';
        try {
          const errorData = await response.json();
          errorDetail = errorData.detail || errorData.message || errorDetail;
        } catch {
          const text = await response.text().catch(() => '');
          if (text) errorDetail = text.slice(0, 100);
        }
        throw new Error(errorDetail);
      }

      setStatus('success');
      setTimeout(() => {
        onSuccess();
        onClose();
      }, 2000);
      
    } catch (error: unknown) {
      console.error('Error processing frames:', error);
      setStatus('error');
      const message = error instanceof Error ? error.message : "Failed to process face. Please try again in better lighting.";
      setErrorMessage(message);
    }
  }, [isStudent, studentName, user, isSuperAdmin, studentId, onSuccess, onClose]);

  useEffect(() => {
    if (status !== 'scanning' || countdown === null) return;

    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => clearTimeout(timer);
    } else if (countdown === 0) {
      // Time to capture!
      if (webcamRef.current) {
        const imageSrc = webcamRef.current.getScreenshot();
        if (imageSrc) {
          framesRef.current.push(imageSrc);
        }
      }
      
      const currentFrame = framesRef.current.length;
      const totalFrames = 5;
      
      setProgress((currentFrame / totalFrames) * 100);
      
      if (currentFrame < totalFrames) {
        // Move to next instruction and reset countdown
        // We use a tiny timeout so the user sees "Capturing..." or the flash effect momentarily
        const flashTimer = setTimeout(() => {
          setInstructionIndex(currentFrame);
          setCountdown(3);
        }, 500);
        return () => clearTimeout(flashTimer);
      } else {
        // Done capturing all frames
        setStatus('processing');
        setCountdown(null);
        processFrames();
      }
    }
  }, [countdown, status, processFrames]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="face-setup-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && status !== 'scanning' && status !== 'processing') {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="bg-white dark:bg-gray-900 rounded-3xl w-full max-w-md overflow-hidden border border-gray-200 dark:border-gray-800 shadow-2xl relative transition-colors duration-300 outline-none"
      >
        
        {/* Header */}
        <div className="flex items-center justify-between p-6 pb-2 border-b border-transparent">
          <h2 id="face-setup-title" className="text-xl font-bold text-gray-900 dark:text-white">Face ID Setup</h2>
          <button 
            type="button"
            onClick={onClose}
            className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 p-2 rounded-full cursor-pointer"
            aria-label="Close Face ID setup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 flex flex-col items-center">
          
          <div className="text-center mb-8">
            <p className="text-gray-500 dark:text-gray-400 text-sm">
              Registering 3D facial profile for <span className="text-gray-900 dark:text-white font-semibold">{studentName}</span>
            </p>
          </div>

          {/* Camera Viewfinder */}
          <div className="relative w-64 h-64 mb-8">
            {/* The circular animated ring */}
            <svg className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none" viewBox="0 0 100 100">
              {/* Background ring */}
              <circle cx="50" cy="50" r="48" fill="none" stroke="#1f2937" strokeWidth="2" />
              
              {/* Progress ring */}
              <circle 
                cx="50" 
                cy="50" 
                r="48" 
                fill="none" 
                stroke={status === 'success' ? '#10b981' : status === 'error' ? '#ef4444' : '#6366f1'} 
                strokeWidth="4" 
                strokeDasharray={`${progress * 3}, 300`} 
                strokeLinecap="round"
                className="transition-all duration-1000 ease-in-out"
              />
              
              {/* Tick marks resembling Face ID */}
              <g className="opacity-30">
                {Array.from({ length: 60 }).map((_, i) => (
                  <line 
                    key={i}
                    x1="50" y1="5" x2="50" y2="9"
                    stroke={i < (progress / 100) * 60 ? '#6366f1' : '#4b5563'} 
                    strokeWidth="1.5"
                    transform={`rotate(${i * 6} 50 50)`}
                    className="transition-colors duration-500"
                  />
                ))}
              </g>
            </svg>

            {/* Webcam Container */}
            <div className="absolute inset-2 rounded-full overflow-hidden bg-gray-950 shadow-inner flex items-center justify-center">
              {status === 'success' ? (
                <div className="flex flex-col items-center justify-center text-emerald-500 animate-in zoom-in duration-500">
                  <CheckCircle2 className="w-20 h-20" />
                </div>
              ) : status === 'processing' ? (
                <div className="flex flex-col items-center justify-center text-indigo-500">
                  <Loader2 className="w-12 h-12 animate-spin mb-2" />
                  <span className="text-sm font-medium animate-pulse">Analyzing...</span>
                </div>
              ) : !hasCameraSupport ? (
                <div className="flex flex-col items-center justify-center p-4 text-center">
                  <AlertCircle className="w-10 h-10 text-amber-400 mb-2" />
                  <span className="text-xs font-semibold text-white">Camera Unavailable</span>
                  <span className="text-[10px] text-slate-400 mt-1 max-w-[180px] leading-tight">
                    Browsers block webcam on HTTP IP. Use localhost or HTTPS portal.
                  </span>
                </div>
              ) : (
                <Webcam
                  audio={false}
                  ref={webcamRef}
                  screenshotFormat="image/jpeg"
                  screenshotQuality={0.88}
                  minScreenshotWidth={640}
                  mirrored={true}
                  videoConstraints={{ facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } }}
                  onUserMediaError={() => setHasCameraSupport(false)}
                  className="w-full h-full object-cover"
                />
              )}
            </div>
            
            {/* Overlay Grid lines for Face ID aesthetic */}
            {status === 'scanning' && (
              <div className="absolute inset-0 pointer-events-none rounded-full overflow-hidden opacity-30">
                <div className="absolute top-1/2 w-full h-[1px] bg-indigo-500/50 shadow-[0_0_8px_2px_rgba(99,102,241,0.5)]"></div>
                <div className="absolute left-1/2 w-[1px] h-full bg-indigo-500/50 shadow-[0_0_8px_2px_rgba(99,102,241,0.5)]"></div>
              </div>
            )}
            
            {/* Center Countdown Overlay */}
            {status === 'scanning' && (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-10">
                {countdown !== null && countdown > 0 && (
                  <span className="text-7xl font-bold text-white drop-shadow-[0_4px_8px_rgba(0,0,0,0.8)] animate-pulse">
                    {countdown}
                  </span>
                )}
                {countdown === 0 && (
                  <span className="text-4xl font-bold text-emerald-400 drop-shadow-[0_4px_8px_rgba(0,0,0,0.8)]">
                    Capturing...
                  </span>
                )}
              </div>
            )}

            {/* Directional Prompts */}
            {status === 'scanning' && (
              <>
                {instructionIndex === 1 && (
                  <>
                    <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 text-emerald-400 font-bold text-xl animate-pulse drop-shadow-md whitespace-nowrap">
                      Right →
                    </div>
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 z-20 pointer-events-none">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/90 text-white font-bold text-base shadow-lg shadow-emerald-500/50 animate-pulse">
                        →
                      </span>
                    </div>
                  </>
                )}
                {instructionIndex === 2 && (
                  <>
                    <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 text-emerald-400 font-bold text-xl animate-pulse drop-shadow-md whitespace-nowrap">
                      ← Left
                    </div>
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 z-20 pointer-events-none">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/90 text-white font-bold text-base shadow-lg shadow-emerald-500/50 animate-pulse">
                        ←
                      </span>
                    </div>
                  </>
                )}
                {instructionIndex === 3 && (
                  <>
                    <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 text-emerald-400 font-bold text-xl animate-pulse drop-shadow-md whitespace-nowrap">
                      ↑ Up
                    </div>
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/90 text-white font-bold text-base shadow-lg shadow-emerald-500/50 animate-pulse">
                        ↑
                      </span>
                    </div>
                  </>
                )}
                {instructionIndex === 4 && (
                  <>
                    <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 text-emerald-400 font-bold text-xl animate-pulse drop-shadow-md whitespace-nowrap">
                      ↓ Down
                    </div>
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/90 text-white font-bold text-base shadow-lg shadow-emerald-500/50 animate-pulse">
                        ↓
                      </span>
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          {/* Instructions / Actions */}
          <div className="min-h-[6rem] flex items-center justify-center text-center w-full">
            {status === 'idle' && (
              canEnroll ? (
                <div className="flex flex-col items-center space-y-3 w-full">
                  <label className="flex items-start gap-2.5 max-w-sm text-left p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 cursor-pointer transition-colors hover:bg-gray-100 dark:hover:bg-gray-800">
                    <input
                      type="checkbox"
                      id="biometric-consent-checkbox"
                      checked={consentConfirmed}
                      onChange={(e) => setConsentConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer w-4 h-4 shrink-0"
                    />
                    <span className="text-xs text-gray-600 dark:text-gray-300 leading-snug">
                      {isStudent
                        ? "I explicitly give my affirmative consent to capture and register my 3D facial biometric embedding for academic attendance and selfie check-in (DPDP Act 2023)."
                        : "I confirm affirmative biometric consent has been obtained from the student for facial attendance recognition (DPDP Act 2023)."}
                    </span>
                  </label>
                  <button 
                    id="btn-start-scanning"
                    onClick={startScanning}
                    disabled={!consentConfirmed}
                    className={`w-full max-w-[220px] py-2.5 rounded-xl font-semibold transition-all flex items-center justify-center cursor-pointer shadow-md ${
                      consentConfirmed 
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20' 
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-400 dark:text-gray-500 cursor-not-allowed opacity-60 shadow-none'
                    }`}
                  >
                    <Camera className="w-5 h-5 mr-2" />
                    {isStudent ? 'Start 5-Angle Scan' : 'Get Started'}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center space-y-2 w-full text-center p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                  <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-semibold text-xs">
                    <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    Administrative Privileges Required
                  </div>
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    Facial biometrics can only be registered or updated by an authorized Administrator or the student themselves upon initial setup.
                  </p>
                </div>
              )
            )}

            {status === 'scanning' && (
              <div className="flex flex-col items-center">
                <p className="text-xl font-bold text-gray-900 dark:text-white mb-1">
                  {INSTRUCTIONS[instructionIndex]}
                </p>
              </div>
            )}

            {status === 'processing' && (
              <p className="text-gray-500 dark:text-gray-400 font-medium">
                Building 3D composite profile...
              </p>
            )}

            {status === 'success' && (
              <p className="text-emerald-600 dark:text-emerald-400 font-semibold text-lg">
                Face ID is Now Set Up
              </p>
            )}

            {status === 'error' && (
              <div className="flex flex-col items-center w-full">
                <div className="flex items-center text-red-500 mb-4">
                  <AlertCircle className="w-5 h-5 mr-2" />
                  <p className="text-sm font-medium">{errorMessage}</p>
                </div>
                <button 
                  onClick={() => setStatus('idle')}
                  className="px-6 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-white font-medium transition-colors text-sm cursor-pointer"
                >
                  Try Again
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
