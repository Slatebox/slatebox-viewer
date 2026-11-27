// The phone's camera and photo library (expo-image-picker), and shrinking the photo before it is sent
// (expo-image-manipulator): 2048 pixels on its longer side, JPEG at 0.85, as base64. Writing it again
// leaves its metadata (the location included) behind on the phone; the server cleans it again anyway.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import type { PhotoSource } from '@/lib/photo'

export const PHOTO_LONG_SIDE = 2048

export class PhotoPermissionDenied extends Error {
  constructor(source: PhotoSource) {
    super(source === 'camera' ? 'Slatebox can’t use the camera. Allow it in Settings.' : 'Slatebox can’t open your photos. Allow it in Settings.')
    this.name = 'PhotoPermissionDenied'
  }
}

/** A photo the person took or chose, ready to send, or null when they cancelled. */
export async function pickPhoto(source: PhotoSource): Promise<{ base64: string; width: number; height: number } | null> {
  const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!permission.granted) throw new PhotoPermissionDenied(source)
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.85,
    exif: false,
    allowsEditing: false,
    // A HEIC photo from the library arrives as JPEG.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
  if (result.canceled || !result.assets?.length) return null
  const asset = result.assets[0]
  const longer = Math.max(asset.width || 0, asset.height || 0)
  const context = ImageManipulator.manipulate(asset.uri)
  if (longer > PHOTO_LONG_SIDE) context.resize(asset.width >= asset.height ? { width: PHOTO_LONG_SIDE, height: null } : { width: null, height: PHOTO_LONG_SIDE })
  const image = await context.renderAsync()
  const out = await image.saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: true })
  if (!out.base64) return null
  return { base64: out.base64, width: out.width, height: out.height }
}
