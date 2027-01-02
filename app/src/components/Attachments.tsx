import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import type { Attachment, LocalDocument, Upload } from "../lib/server";
import type { SharedFile } from "../lib/share-payload";
import { radius, space, typography, useTheme, createThemedStyles, linkUnderline, pressedDim } from "../lib/theme";
import { formatFileSize, isPreviewImage, isPreviewVideo, jpegPhotoUpload, MAX_FILE_BYTES, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES, uploadImageUri, uploadMediaMime, validateAttachmentSelection } from "../lib/media";
import { PICTURE_MAX_HEIGHT, pictureBox, pictureSize, rememberSize, sameBox, sizeFor } from "../lib/picture-box";
import { PROJECT_FILE_MAX } from "../lib/project-details";
import { LOADER_DELAY_MS, LOADER_FADE_MS } from "../lib/serve-loop";
import { MediaGalleryProvider, useAttachmentContent, useMediaGallery } from "./MediaGallery";
import { DraftVideoPreview, VideoPreview } from "./VideoMedia";
import { AppIcon } from "./AppIcon";
import { Button } from "./Button";

export type DraftAttachment = Upload & { uri: string; size: number; mime: string };
class TooLarge extends Error {}
async function readFile(uri: string, size?: number, blob?: Blob, limit = MAX_FILE_BYTES, remaining = MAX_UPLOAD_BYTES) {
  const tooLarge = () => new TooLarge(limit === MAX_VIDEO_BYTES ? "Choose videos and files under 25 MB each" : "Choose photos under 5 MB each");
  const check = (bytes: number) => {
    if (bytes > limit) throw tooLarge();
    if (bytes > remaining) throw new TooLarge("Attachments must be under 30 MB total");
  };
  if (size) check(size);
  if (Platform.OS !== "web") {
    const file = new File(uri);
    check(file.size);
    return { data: await file.base64(), size: file.size };
  }
  const file = blob ?? await (await fetch(uri)).blob();
  check(file.size);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]!);
    reader.onerror = () => reject(new Error("Couldn't read this file"));
    reader.readAsDataURL(file);
  });
  return { data, size: file.size };
}

// Screenshots and camera photos are often over 5 MB (and the agent's model
// refuses images over 5 MB), so shrink big photos instead of refusing them.
const SHRINK_STEPS = [[2560, 0.85], [2048, 0.8], [1600, 0.75], [1200, 0.7]] as const;
async function shrinkPhoto(uri: string, name: string | null | undefined, width?: number, height?: number, maxBytes = MAX_FILE_BYTES): Promise<DraftAttachment> {
  try {
    if (!width || !height) {
      const ref = await ImageManipulator.manipulate(uri).renderAsync();
      width = ref.width; height = ref.height;
    }
    for (const [edge, compress] of SHRINK_STEPS) {
      const context = ImageManipulator.manipulate(uri);
      if (Math.max(width, height) > edge) context.resize(width >= height ? { width: edge } : { height: edge });
      const image = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
      const data = image.base64?.replace(/^data:[^,]*,/, "");
      if (!data) continue;
      try { return { ...jpegPhotoUpload(name, data, maxBytes), ...pictureSize(image) }; } catch { /* still too big: try the next step */ }
    }
  } catch { /* fall through to the message below */ }
  throw new Error("Couldn't make this photo small enough to send. Try a smaller one.");
}
const shrinkable = (error: unknown) => error instanceof TooLarge || (error instanceof Error && /under 5 MB/.test(error.message));

export async function pickAttachments(mediaLibrary: boolean, existing: readonly DraftAttachment[] = [], { limit = 4, imagesOnly = false }: { limit?: 1 | 2 | 3 | 4; imagesOnly?: boolean } = {}): Promise<DraftAttachment[]> {
  const count = limit - existing.length;
  const limitMessage = limit === 1 ? "Attach one file" : `Attach up to ${limit} files`;
  if (count <= 0) throw new Error(limitMessage);
  const files: DraftAttachment[] = [];
  let remaining = MAX_UPLOAD_BYTES - existing.reduce((total, file) => total + file.size, 0);
  const add = (file: DraftAttachment) => {
    if (imagesOnly && !file.mime.startsWith("image/")) throw new Error("Choose an image");
    validateAttachmentSelection([...existing, ...files, file]);
    files.push(file); remaining -= file.size;
  };
  if (mediaLibrary) {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: imagesOnly ? ["images"] : ["images", "videos"], allowsMultipleSelection: limit > 1, selectionLimit: count, orderedSelection: limit > 1, quality: 0.85, base64: true });
    if (result.canceled) return [];
    if (result.assets.length > count) throw new Error(limitMessage);
    // Read one selection at a time, rejecting its size before creating base64.
    // Several large clips should never be decoded concurrently on a phone.
    for (const asset of result.assets) {
      const video = asset.type === "video" || asset.type === "pairedVideo" || asset.mimeType?.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(asset.fileName ?? asset.uri);
      if (video) {
        if (imagesOnly) throw new Error("Choose an image");
        const content = await readFile(asset.uri, asset.fileSize, asset.file, MAX_VIDEO_BYTES, remaining);
        const mime = uploadMediaMime(content.data);
        if (!mime || !isPreviewVideo({ mime })) throw new Error("Choose an MP4, MOV, or WebM video");
        const extension = mime === "video/quicktime" ? "mov" : mime === "video/webm" ? "webm" : "mp4";
        add({ name: asset.fileName || `video.${extension}`, uri: asset.uri, mime, ...content });
        continue;
      }
      const supported = /^image\/(png|jpeg|gif|webp)$/i.test(asset.mimeType ?? "") || (!asset.mimeType && /\.(png|jpe?g|gif|webp)$/i.test(asset.fileName ?? asset.uri));
      const shrink = () => shrinkPhoto(asset.uri, asset.fileName, asset.width, asset.height, Math.min(MAX_FILE_BYTES, remaining));
      // The photo library says how big each photo is; it goes up with the photo (lib/picture-box.ts).
      const measured = pictureSize(asset);
      if (!supported && asset.base64) {
        try { add({ ...jpegPhotoUpload(asset.fileName, asset.base64, MAX_FILE_BYTES), ...measured }); }
        catch (error) { if (!shrinkable(error)) throw error; add(await shrink()); }
        continue;
      }
      if (!supported) throw new Error("Couldn't prepare this photo. Choose a JPEG or PNG image.");
      let content: { data: string; size: number };
      try { content = await readFile(asset.uri, asset.fileSize, asset.file, MAX_FILE_BYTES, remaining); }
      catch (error) { if (!shrinkable(error)) throw error; add(await shrink()); continue; }
      const mime = uploadMediaMime(content.data);
      if (!mime || !/^image\/(png|jpeg|gif|webp)$/.test(mime)) {
        if (asset.base64) { add({ ...jpegPhotoUpload(asset.fileName, asset.base64, MAX_FILE_BYTES), ...measured }); continue; }
        throw new Error("Couldn't prepare this photo. Choose a JPEG or PNG image.");
      }
      add({ name: asset.fileName || "photo.jpg", uri: asset.uri, mime, ...content, ...measured });
    }
    return files;
  }
  const result = await DocumentPicker.getDocumentAsync({ type: imagesOnly ? "image/*" : "*/*", multiple: limit > 1, copyToCacheDirectory: true });
  if (result.canceled) return [];
  if (result.assets.length > count) throw new Error(limitMessage);
  for (const asset of result.assets) {
    const mayBeVideo = asset.mimeType?.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(asset.name);
    const mayBePhoto = asset.mimeType?.startsWith("image/") || /\.(png|jpe?g|gif|webp|heic|heif)$/i.test(asset.name);
    let content: { data: string; size: number };
    try { content = await readFile(asset.uri, asset.size, asset.file, mayBePhoto && !mayBeVideo ? MAX_FILE_BYTES : MAX_VIDEO_BYTES, remaining); }
    catch (error) {
      if (!mayBePhoto || !shrinkable(error)) throw error;
      add(await shrinkPhoto(asset.uri, asset.name, undefined, undefined, Math.min(MAX_FILE_BYTES, remaining)));
      continue;
    }
    add({ name: asset.name, uri: asset.uri, mime: uploadMediaMime(content.data) || "application/octet-stream", ...content });
  }
  return files;
}

// Documents and design files are never read whole: they upload in chunks
// straight from the picked file when the message is sent.
/** Web paste/drop: turns clipboard files into drafts (images and videos inline, anything else as a document). */
export async function attachmentsFromFiles(list: readonly (Blob & { name?: string })[], existing: readonly DraftAttachment[] = []): Promise<DraftAttachment[]> {
  const count = 4 - existing.length;
  if (count <= 0 || !list.length) throw new Error("Attach up to 4 files");
  if (list.length > count) throw new Error("Attach up to 4 files");
  const files: DraftAttachment[] = [];
  let remaining = MAX_UPLOAD_BYTES - existing.reduce((total, file) => total + file.size, 0);
  for (const [i, blob] of list.entries()) {
    const uri = URL.createObjectURL(blob);
    const kind = blob.type.startsWith("video/") ? "video" : blob.type.startsWith("image/") ? "image" : "document";
    let file: DraftAttachment;
    if (kind === "document") {
      file = { name: blob.name || `file-${i + 1}`, data: "", uri, size: blob.size, mime: "application/octet-stream", document: { uri, size: blob.size, blob } };
    } else {
      const content = await readFile(uri, blob.size, blob, kind === "video" ? MAX_VIDEO_BYTES : MAX_FILE_BYTES, remaining);
      const mime = uploadMediaMime(content.data) || "application/octet-stream";
      if (kind === "image" && !/^image\/(png|jpeg|gif|webp)$/.test(mime)) throw new Error("Paste a JPEG or PNG image");
      const ext = mime.split("/")[1] === "jpeg" ? "jpg" : mime.split("/")[1] || "bin";
      file = { name: blob.name && blob.name !== "image.png" ? blob.name : `${kind === "video" ? "video" : "pasted-image"}-${Date.now()}-${i + 1}.${ext}`, uri, mime, ...content };
    }
    validateAttachmentSelection([...existing, ...files, file]);
    files.push(file); remaining -= file.size;
  }
  return files;
}

/** One file for a project (components/ProjectDetails.tsx), read whole: it goes up in one request. */
export async function pickProjectFile(): Promise<{ name: string; data: string } | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: false, copyToCacheDirectory: true });
  const asset = picked.assets?.[0];
  if (picked.canceled || !asset) return null;
  const size = asset.size ?? asset.file?.size ?? (Platform.OS !== "web" ? new File(asset.uri).size : 0);
  if (size > PROJECT_FILE_MAX) throw new Error("Choose a file under 20 MB");
  return { name: asset.name, data: (await readFile(asset.uri, size, asset.file, PROJECT_FILE_MAX, PROJECT_FILE_MAX)).data };
}

export async function pickDocuments(existing: readonly DraftAttachment[] = []): Promise<DraftAttachment[]> {
  const count = 4 - existing.length;
  if (count <= 0) throw new Error("Attach up to 4 files");
  const result = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: count > 1, copyToCacheDirectory: true });
  if (result.canceled) return [];
  if (result.assets.length > count) throw new Error("Attach up to 4 files");
  const files: DraftAttachment[] = [];
  for (const asset of result.assets) {
    const size = asset.size ?? asset.file?.size ?? (Platform.OS !== "web" ? new File(asset.uri).size : 0);
    if (!size) throw new Error("Couldn't read this file");
    const file: DraftAttachment = { name: asset.name, data: "", uri: asset.uri, size, mime: "application/octet-stream", document: { uri: asset.uri, size, blob: asset.file } };
    validateAttachmentSelection([...existing, ...files, file]);
    files.push(file);
  }
  return files;
}

/**
 * Files handed over by the share sheet (share-payload.ts), read the way the pickers above read
 * theirs: photos inline and shrunk under 5 MB when needed (HEIC becomes JPEG), videos inline under
 * 25 MB, anything else as a document that uploads in chunks when the message is sent.
 */
export async function draftsFromShared(shared: readonly SharedFile[]): Promise<DraftAttachment[]> {
  if (shared.length > 4) throw new Error("Share up to 4 files at a time");
  const files: DraftAttachment[] = [];
  let remaining = MAX_UPLOAD_BYTES;
  const add = (file: DraftAttachment) => {
    validateAttachmentSelection([...files, file]);
    files.push(file); remaining -= file.document ? 0 : file.size;
  };
  for (const item of shared) {
    if (item.kind === "image") {
      const shrink = () => shrinkPhoto(item.uri, item.name, undefined, undefined, Math.min(MAX_FILE_BYTES, remaining));
      let content: { data: string; size: number };
      try { content = await readFile(item.uri, item.size ?? undefined, undefined, MAX_FILE_BYTES, remaining); }
      catch (error) { if (!shrinkable(error)) throw error; add(await shrink()); continue; }
      const mime = uploadMediaMime(content.data);
      if (!mime || !/^image\/(png|jpeg|gif|webp)$/.test(mime)) { add(await shrink()); continue; }
      add({ name: item.name, uri: item.uri, mime, ...content });
      continue;
    }
    if (item.kind === "video") {
      const content = await readFile(item.uri, item.size ?? undefined, undefined, MAX_VIDEO_BYTES, remaining);
      const mime = uploadMediaMime(content.data);
      if (!mime || !isPreviewVideo({ mime })) throw new Error(`${item.name} isn't a video Servant can send. Share an MP4, MOV or WebM video`);
      add({ name: item.name, uri: item.uri, mime, ...content });
      continue;
    }
    const size = item.size || await sharedFileSize(item.uri);
    if (!size) throw new Error(`Couldn't read ${item.name}`);
    add({ name: item.name, data: "", uri: item.uri, size, mime: "application/octet-stream", document: { uri: item.uri, size } });
  }
  return files;
}
async function sharedFileSize(uri: string) {
  if (Platform.OS !== "web") return new File(uri).size;
  return (await (await fetch(uri)).blob()).size;
}

/** Reads `length` bytes at `offset` without loading the whole file. */
export function documentReader(document: LocalDocument) {
  if (Platform.OS === "web") {
    let blob: Promise<Blob> | null = document.blob ? Promise.resolve(document.blob) : null;
    return async (offset: number, length: number) => {
      blob ??= fetch(document.uri).then(r => r.blob());
      return new Uint8Array(await (await blob).slice(offset, offset + length).arrayBuffer());
    };
  }
  return async (offset: number, length: number) => {
    const handle = new File(document.uri).open();
    try { handle.offset = offset; return await handle.readBytes(length); }
    finally { handle.close(); }
  };
}

export function DraftAttachments({ files, onRemove, disabled }: { files: DraftAttachment[]; onRemove: (index: number) => void; disabled: boolean }) {
  const styles = useStyles();
  return <ScrollView horizontal accessibilityLabel="Selected attachments" contentContainerStyle={styles.drafts}>
    {files.map((file, i) => <View key={i} style={styles.draft}>
      {isPreviewVideo(file) ? <View style={styles.draftImage}><DraftVideoPreview uri={file.uri} name={file.name} /></View> : file.mime.startsWith("image/") ? <Image source={{ uri: file.uri }} accessibilityLabel={file.name} style={styles.draftImage} resizeMode="cover" /> : <View style={styles.draftFile}><Text style={styles.fileType}>File</Text></View>}
      <Text numberOfLines={1} style={styles.draftName}>{file.name}</Text>
      <Button label="Remove" accessibilityLabel={`Remove ${file.name}`} kind="danger" compact disabled={disabled} onPress={() => onRemove(i)} style={styles.remove} />
    </View>)}
  </ScrollView>;
}

// The spinner is drawing only: the view around it says "Loading image" to a screen reader.
const drawingOnly = Platform.OS === "web" ? { "aria-hidden": true } as const : { accessible: false, accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;

// A picture's spinner waits a quarter of a second like the other loaders (lib/serve-loop.ts): a picture that
// arrives in that time never shows one. It holds its place, and a screen reader hears "Loading image" at once.
function PictureLoading() {
  const { colors } = useTheme();
  const [shown] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const appear = Animated.timing(shown, { toValue: 1, duration: LOADER_FADE_MS, delay: LOADER_DELAY_MS, easing: Easing.linear, useNativeDriver: Platform.OS !== "web" });
    appear.start();
    return () => appear.stop();
  }, [shown]);
  return <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading image" accessibilityState={{ busy: true }}>
    <Animated.View style={{ opacity: shown }} {...drawingOnly}><ActivityIndicator color={colors.blue} /></Animated.View>
  </View>;
}

// A browser's load event does not say how big the picture is, and by the time it is delivered it no longer
// names the picture either. The picture does: react-native-web keeps an <img> of it inside the view.
function browserPictureSize(view: unknown) {
  const picture = (view as { querySelector?: (selector: string) => { naturalWidth?: number; naturalHeight?: number } | null } | null)?.querySelector?.("img");
  return picture ? { width: picture.naturalWidth, height: picture.naturalHeight } : null;
}

function ImageAttachment({ file, tiled }: { file: Attachment; tiled: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const content = useAttachmentContent(file);
  const gallery = useMediaGallery();
  // The box has the picture's own shape from the first frame, so nothing under it moves when the picture
  // arrives (lib/picture-box.ts). The size comes with the message; for a picture from before the server kept
  // sizes it is the one remembered from loading it, and until then the box is 4:3 as it always was.
  const [size, setSize] = useState(() => sizeFor(file));
  const picture = useRef<ComponentRef<typeof Image>>(null);
  const [decodeError, setDecodeError] = useState(false);
  const failed = !!content.error || decodeError;
  const retry = () => { setDecodeError(false); content.retry(); };
  const box = tiled ? null : pictureBox(size);
  return <View style={box ? [styles.singlePhoto, { maxWidth: box.maxWidth }] : styles.tile}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open image ${file.name} in conversation gallery`} accessibilityHint="View full screen and swipe through shared files" onPress={() => gallery?.open(file)} style={({ pressed }) => [styles.photo, { aspectRatio: box ? box.aspectRatio : 1 }, pressed && styles.pressed]}>
      {content.uri && !decodeError ? <Image ref={picture} source={{ uri: content.uri }} accessibilityLabel={file.name} resizeMode={tiled ? "cover" : "contain"} style={StyleSheet.absoluteFill} onLoad={event => {
        // A phone says the decoded size in the event; in a browser the picture on the page says it.
        const loaded = pictureSize(Platform.OS === "web" ? browserPictureSize(picture.current) : event.nativeEvent.source);
        if (!loaded) return;
        rememberSize(file.id, loaded);
        // On a phone a box drawn without the size takes the picture's shape now, as it always did. In a
        // browser the box on screen is left as it is: it never changed shape there, and the next time this
        // picture is drawn its box starts right.
        if (Platform.OS !== "web" && !sameBox(size, loaded)) setSize(loaded);
      }} onError={() => setDecodeError(true)} /> : <View style={styles.photoPlaceholder}>
        {failed ? <><AppIcon name="paperclip" size={24} color={colors.muted} /><Text style={styles.placeholderText}>Preview unavailable</Text></> : <PictureLoading />}
      </View>}
      <View style={styles.openBadge}><AppIcon name="plus" color={colors.white} size={15} /></View>
    </Pressable>
    {failed ? <Pressable accessibilityRole="button" onPress={retry} style={({ pressed }) => [styles.retry, pressed && pressedDim]}><Text style={styles.retryText}>Retry image</Text></Pressable> : null}
  </View>;
}

function FileAttachment({ file }: { file: Attachment }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const gallery = useMediaGallery();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}, ${formatFileSize(file.size)}`} accessibilityHint="View in the conversation gallery" onPress={() => gallery?.open(file)} style={({ pressed }) => [styles.file, pressed && styles.pressed]}>
    <View style={styles.fileIcon}><AppIcon name="paperclip" size={23} color={colors.blueDark} /></View>
    <View style={styles.fileCopy}><Text style={styles.filename} numberOfLines={2}>{file.name}</Text><Text style={styles.fileMeta}>{formatFileSize(file.size)} · {file.name.split(".").pop() || "File"}</Text></View>
    <AppIcon name="chevronRight" color={colors.muted} size={18} />
  </Pressable>;
}

function AttachmentTiles({ files }: { files: Attachment[] }) {
  const styles = useStyles();
  const media = files.filter(file => isPreviewImage(file) || isPreviewVideo(file));
  const documents = files.filter(file => !isPreviewImage(file) && !isPreviewVideo(file));
  return <View style={styles.attachments}>
    {media.length ? <View style={styles.photos}>{media.map(file => isPreviewVideo(file) ? <VideoPreview key={file.id} file={file} tiled={media.length > 1} /> : <ImageAttachment key={file.id} file={file} tiled={media.length > 1} />)}</View> : null}
    {documents.map(file => <FileAttachment key={file.id} file={file} />)}
  </View>;
}

export function Attachments({ files }: { files: Attachment[] }) {
  const gallery = useMediaGallery();
  if (!files.length) return null;
  if (gallery) return <AttachmentTiles files={files} />;
  return <MediaGalleryProvider items={files.map(file => ({ ...file, messageId: "", sender: { id: "", name: "" }, createdAt: 0 }))}>
    <AttachmentTiles files={files} />
  </MediaGalleryProvider>;
}

/** Optimistic uploads remain local until the server supplies an attachment ID. */
export function PendingAttachments({ files, progress }: { files: Upload[]; progress?: string | null }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <View accessibilityLabel="Attachments being sent" style={styles.attachments}>
    <View style={styles.photos}>{files.map((file, index) => {
      const uri = uploadImageUri(file);
      const video = isPreviewVideo({ mime: uploadMediaMime(file.data) || "" });
      // One picture on its way has the shape it will have once the server's copy takes its place.
      const box = files.length > 1 ? null : pictureBox(pictureSize(file));
      return uri ? <View key={index} style={[box ? styles.singlePhoto : styles.tile, styles.photo, box ? box : styles.square]}><Image source={{ uri }} accessibilityLabel={file.name} resizeMode="cover" style={StyleSheet.absoluteFill} /><View style={styles.pendingBadge}><ActivityIndicator size="small" color={colors.white} /><Text style={styles.pendingText}>Sending</Text></View></View>
        : <View key={index} accessibilityLabel={video ? `Sending video ${file.name}` : `Sending file ${file.name}`} style={styles.pendingFile}>{video ? <Text style={styles.videoLabel}>▶ Video</Text> : <AppIcon name="paperclip" color={colors.muted} />}<Text numberOfLines={1} style={styles.filename}>{file.name}</Text>{file.document && progress ? <Text style={styles.fileMeta}>{progress}</Text> : null}<ActivityIndicator size="small" color={colors.blue} /></View>;
    })}</View>
  </View>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  drafts: { padding: space.xs, gap: space.xs },
  draft: { width: 120, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: radius.md, overflow: "hidden" },
  draftImage: { width: "100%", height: 72 },
  draftFile: { height: 72, backgroundColor: colors.blueSoft, alignItems: "center", justifyContent: "center" },
  fileType: { ...typography.label, color: colors.blueDark },
  draftName: { ...typography.caption, marginTop: space.xs, paddingHorizontal: space.xs, color: colors.ink },
  remove: { margin: space.xs },
  attachments: { marginTop: space.xs, gap: space.xs },
  // Several pictures are square tiles, two to a line, and no tile is bigger than one picture alone may be tall. In a
  // wide window two tiles used to fill the whole conversation: 640 points each on a full-screen Mac, cut flat at 380.
  photos: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "flex-start", maxWidth: PICTURE_MAX_HEIGHT * 2 + 6 },
  singlePhoto: { width: "100%", maxWidth: 480 },
  tile: { width: "48%", flexGrow: 1, flexBasis: "48%", maxWidth: "50%" },
  square: { aspectRatio: 1 },
  photo: { overflow: "hidden", borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, maxHeight: 380 },
  photoPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xs, padding: space.sm },
  placeholderText: { ...typography.caption, color: colors.muted, textAlign: "center" },
  openBadge: { position: "absolute", right: space.xs, bottom: space.xs, width: 26, height: 26, borderRadius: radius.pill, backgroundColor: "#0007", alignItems: "center", justifyContent: "center" },
  retry: { minHeight: 44, justifyContent: "center", alignItems: "center" },
  retryText: { ...typography.captionStrong, color: colors.blue, ...linkUnderline },
  pressed: { opacity: 0.75 },
  file: { minHeight: 64, padding: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", gap: space.sm },
  fileIcon: { width: 40, height: 44, borderRadius: radius.sm, alignItems: "center", justifyContent: "center", backgroundColor: colors.blueSoft },
  fileCopy: { flex: 1, minWidth: 0 },
  filename: { ...typography.label, color: colors.ink, flexShrink: 1, minWidth: 0 },
  fileMeta: { ...typography.meta, color: colors.muted, marginTop: space.xxs },
  pendingBadge: { position: "absolute", bottom: space.xs, right: space.xs, borderRadius: radius.pill, backgroundColor: "#0009", paddingHorizontal: space.sm, paddingVertical: space.xxs, flexDirection: "row", alignItems: "center", gap: space.xs },
  pendingText: { ...typography.meta, color: colors.white },
  videoLabel: { ...typography.captionStrong, color: colors.blueDark },
  pendingFile: { width: "100%", flexDirection: "row", alignItems: "center", padding: space.sm, gap: space.xs, borderRadius: radius.md, backgroundColor: colors.surface },
}));
