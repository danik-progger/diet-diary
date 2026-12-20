export async function prepareImage(file: File): Promise<string> {
  if (file.size > 20_000_000) throw new Error("Image is too large to attach.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read the image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/jpeg", 0.68);
    if (image.length > 250_000) throw new Error("Image is too large to save.");
    return image;
  } finally {
    bitmap.close();
  }
}
