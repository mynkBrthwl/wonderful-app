/**
 * OCR abstraction layer for Eyes mode.
 * On web: uses TextDetector (Chrome only).
 * On native: to be implemented via Capacitor plugin.
 */
export async function detectText(video) {
  if ('TextDetector' in window) {
    const res = await new window.TextDetector().detect(video);
    return res?.map(r => r.rawValue).join('\n') || '';
  }
  
  // Native path: to be implemented later
  if (window.Capacitor?.Plugins?.TextRecognition) {
    // Capture frame from video to canvas
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0);
    
    // Convert to base64
    const base64Data = canvas.toDataURL('image/jpeg', 0.8);
    
    // Call native plugin
    const result = await window.Capacitor.Plugins.TextRecognition.processImage({
      image: base64Data
    });
    return result.text || '';
  }
  
  throw new Error('OCR unavailable');
}