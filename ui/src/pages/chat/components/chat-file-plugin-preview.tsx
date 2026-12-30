import { createMemo, createSignal, onSettled, Show, type Element } from "solid-js";
import { isSvgImageMediaPath } from "../../../lib/media-file-extension.ts";
import { pathDisplayName } from "../../../lib/path-display.ts";
import { useOptionalApplication } from "../../../lib/reactive/context.ts";
import { sharedPluginsProjection } from "../../../lib/reactive/shared-application-projections.ts";
import { PluginView } from "../../../plugins/control-ui-view.solid.tsx";
import { AttachmentPreviewSkeleton } from "./chat-attachment-card-solid.tsx";
import {
  DOCUMENT_PREVIEW_MAX_BYTES,
  DOCUMENT_PREVIEW_TIMEOUT_MS,
  readDocumentPreviewBytes,
} from "./chat-document-preview.ts";
import type { FileViewControls } from "./chat-file-reader-controls.ts";
import { isHtmlDocument } from "./chat-html-preview.ts";
import type {
  ChatDetailPanelContent,
  FilePreviewSource,
  FileSidebarContent,
} from "./chat-sidebar-content-types.ts";

export function createFilePreviewRendererForName(
  target: () => { name: string; mimeType?: string } | undefined,
) {
  const plugins = useOptionalApplication()?.plugins;
  const runtime = plugins && sharedPluginsProjection(plugins);
  return createMemo(() => {
    const item = target();
    if (!item) {
      return undefined;
    }
    const mimeType = item.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    if (
      mimeType === "text/markdown" ||
      /\.(?:md|markdown|mkd)$/i.test(item.name) ||
      mimeType === "application/pdf" ||
      /\.pdf$/i.test(item.name) ||
      isHtmlDocument(mimeType, item.name) ||
      isSvgImageMediaPath(item.name, mimeType)
    ) {
      return undefined;
    }
    const extension = item.name.match(/\.([a-z0-9_-]+)$/i)?.[1]?.toLowerCase();
    if (!extension) {
      return undefined;
    }
    const match = runtime
      ?.read()
      .registrations("filePreviewRenderers")
      .find((entry) => entry.value.extensions.includes(extension));
    return match && { key: match.key, signal: match.signal };
  });
}

export function createFilePreviewRenderer(content: () => ChatDetailPanelContent | null) {
  return createFilePreviewRendererForName(() => {
    const file = content();
    if (file?.kind === "file" && file.sessionFileSource) {
      return { name: file.name, mimeType: file.mimeType ?? undefined };
    }
    if (
      file?.kind === "markdown" &&
      file.fileDownload &&
      file.file &&
      (file.file.sizeBytes ?? 0) <= DOCUMENT_PREVIEW_MAX_BYTES
    ) {
      return { name: file.fileDownload.name };
    }
    if (
      file?.kind === "attachment" &&
      (file.attachmentKind ?? "document") === "document" &&
      (file.sizeBytes ?? 0) <= DOCUMENT_PREVIEW_MAX_BYTES
    ) {
      return { name: file.title, mimeType: file.mimeType ?? undefined };
    }
    return undefined;
  });
}

export function FilePluginPreview(props: {
  renderer?: FileViewControls["filePreviewRenderer"];
  name: string;
  source?: FilePreviewSource | FileSidebarContent | string;
  active?: boolean;
  onFailure?: () => void;
  children?: Element;
}) {
  const source = createMemo(
    () =>
      props.active !== false && props.renderer && props.source
        ? { file: props.source, renderer: props.renderer }
        : undefined,
    {
      equals: (a, b) =>
        a?.file === b?.file &&
        a?.renderer.key === b?.renderer.key &&
        a?.renderer.signal === b?.renderer.signal,
    },
  );
  return (
    <Show when={source()} keyed fallback={props.children}>
      {({ file, renderer }) => {
        const [bytes, setBytes] = createSignal<Uint8Array>();
        const [failed, setFailed] = createSignal(false);
        const fail = () => {
          setFailed(true);
          props.onFailure?.();
        };
        onSettled(() => {
          if (typeof file !== "string" && "content" in file) {
            const encoded = new TextEncoder().encode(file.content);
            if (encoded.byteLength > DOCUMENT_PREVIEW_MAX_BYTES) {
              fail();
            } else {
              setBytes(encoded);
            }
            return undefined;
          }
          const controller = new AbortController();
          const signal = AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(DOCUMENT_PREVIEW_TIMEOUT_MS),
          ]);
          void readDocumentPreviewBytes(file, signal).then(
            (value) => {
              if (!signal.aborted) {
                setBytes(new Uint8Array(value));
              }
            },
            () => {
              if (!controller.signal.aborted) {
                fail();
              }
            },
          );
          return () => controller.abort();
        });
        return (
          <Show when={!failed()} fallback={props.children}>
            <Show when={bytes()} fallback={<AttachmentPreviewSkeleton />}>
              {(value) => (
                <PluginView
                  kind="filePreviewRenderers"
                  contributionKey={renderer.key}
                  props={{ name: pathDisplayName(props.name), bytes: value() }}
                  mountDefaultView={() => {
                    fail();
                    return () => {};
                  }}
                />
              )}
            </Show>
          </Show>
        );
      }}
    </Show>
  );
}
