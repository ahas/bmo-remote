<template>
  <!-- One terminal: what the connection is doing, the terminal, and on a phone the
       extra keys. The remote screen's tab and a window of its own both stand on it. The terminal is
       dark in either screen mode, so its controls take the dark colours too. -->
  <div class="dark flex min-h-0 flex-col bg-black text-white">
    <div class="relative flex min-h-0 flex-1 flex-col">
      <RemoteTerminal ref="terminal" :id="props.id" :active="props.active" class="flex-1" />

      <!-- What the connection is doing is laid over the terminal's top edge, so the terminal keeps the
           size its place has whatever the connection is doing (docs/remote.md, 「Rules the interface
           keeps」). -->
      <div
        v-if="lastError"
        role="alert"
        class="absolute inset-x-0 top-0 z-10 flex h-10 items-center gap-2 border-b border-white/10 bg-black/85 px-3 text-sm text-error"
      >
        <UIcon name="i-material-symbols-error-outline" class="size-4 shrink-0" />
        <span class="min-w-0 flex-1 truncate">{{ lastError }}</span>
        <UButton color="error" variant="ghost" size="sm" icon="i-material-symbols-refresh" :label="$t('remote.action.reconnect')" @click="reconnect()" />
      </div>
      <!-- A sentence with a way out, so it wraps at a phone's width rather than being cut. -->
      <div
        v-else-if="clipboardBlocked"
        role="alert"
        class="absolute inset-x-0 top-0 z-10 flex min-h-10 items-center gap-2 border-b border-white/10 bg-black/85 px-3 py-2 text-sm text-warning"
      >
        <UIcon name="i-material-symbols-content-paste-off" class="size-4 shrink-0" />
        <span class="min-w-0 break-keep">{{ $t("remote.status.clipboard_blocked", { keys: pasteKeys }) }}</span>
      </div>
      <div
        v-else-if="statusLabel"
        role="status"
        class="absolute inset-x-0 top-0 z-10 flex h-10 items-center gap-2 border-b border-white/10 bg-black/85 px-3 text-sm text-white/70"
      >
        <UIcon
          :name="status === 'closed' ? 'i-material-symbols-stop-circle-outline' : 'i-material-symbols-progress-activity'"
          class="size-4 shrink-0"
          :class="status === 'closed' ? '' : 'animate-spin motion-reduce:animate-none'"
        />
        <span class="min-w-0 truncate">{{ statusLabel }}</span>
      </div>
    </div>

    <RemoteExtraKeys v-if="showExtraKeys" :armed-modifiers="armedModifiers" @press="sendKey" @modifier="armModifier" />
  </div>
</template>

<script setup lang="ts">
import { useTerminalExtraKeys } from "../domain/remote/terminal-hub";
import { useNarrow } from "bmo-ui/app/domain/screen";

import type { RemoteTerminalSession, TerminalModifier } from "../domain/remote/terminal-hub";

interface Props {
  id: string;
  active?: boolean;
}

const { t } = useI18n();
const props = withDefaults(defineProps<Props>(), { active: true });
const emit = defineEmits<{ ended: [] }>();

const terminal = useTemplateRef<{ session: RemoteTerminalSession | null }>("terminal");
// A component instance unwraps the refs it exposes.
const session = computed(() => terminal.value?.session ?? null);
const status = computed(() => session.value?.status.value ?? "idle");
const lastError = computed(() => session.value?.lastError.value ?? null);
const armedModifiers = computed<readonly TerminalModifier[]>(() => session.value?.armedModifiers.value ?? []);

// A session that ends while it is watched goes with its tab.
watch(status, (now) => {
  if (now === "closed") emit("ended");
});

const statusLabel = computed(() => {
  switch (status.value) {
    case "opening":
      return t("remote.status.connecting");
    case "idle":
      return t("remote.status.reconnecting");
    case "closed":
      return t("remote.status.session_ended");
    default:
      return "";
  }
});

// A refused read of the clipboard is told for a few seconds, with the key that pastes without one.
const CLIPBOARD_NOTICE_MS = 6000;

const clipboardBlocked = ref(false);
const pasteKeys = /Mac|iP(hone|ad)/.test(navigator.platform) ? "Cmd+V" : "Ctrl+Shift+V";
let clipboardNotice: ReturnType<typeof setTimeout> | undefined;

watch(
  () => session.value?.clipboardRefusals.value,
  (count, before) => {
    // A panel that comes to a session already refused once says nothing of it.
    if (before === undefined || !count || count <= before) return;

    clipboardBlocked.value = true;
    clearTimeout(clipboardNotice);
    clipboardNotice = setTimeout(() => {
      clipboardBlocked.value = false;
    }, CLIPBOARD_NOTICE_MS);
  }
);

// The owner's choice of the extra keys, made in the terminal's settings; no choice follows the screen's width.
const narrow = useNarrow();
const extraKeys = useTerminalExtraKeys();
const showExtraKeys = computed(() => extraKeys.choice.value ?? narrow.value);

onMounted(() => extraKeys.restore());

// Focus is left where it is: the keys keep it from moving, and moving it back would raise the phone's
// keyboard over the keys the owner is using.
function sendKey(data: string): void {
  session.value?.resetInput();
  session.value?.input(data);
}

function armModifier(modifier: TerminalModifier): void {
  session.value?.resetInput();
  session.value?.toggleModifier(modifier);
}

function reconnect(): void {
  session.value?.reconnect();
}

// A phone keyboard going down leaves focus in the terminal, and the next press anywhere raises it
// again over the extra keys. Focus is let go when the keyboard goes.
let stopWatchingKeyboard: (() => void) | null = null;

function watchSoftKeyboard(): () => void {
  if (navigator.maxTouchPoints === 0) return () => {};

  let tallest = window.innerHeight;
  let wasOpen = false;

  const onResize = (): void => {
    tallest = Math.max(tallest, window.innerHeight);

    // Generous, to tell the keyboard from the address bar folding.
    const isOpen = tallest - window.innerHeight > 150;

    if (wasOpen && !isOpen && props.active) session.value?.blur();

    wasOpen = isOpen;
  };

  window.visualViewport?.addEventListener("resize", onResize);
  window.addEventListener("resize", onResize);

  return () => {
    window.visualViewport?.removeEventListener("resize", onResize);
    window.removeEventListener("resize", onResize);
  };
}

onMounted(() => {
  stopWatchingKeyboard = watchSoftKeyboard();
});

onBeforeUnmount(() => {
  clearTimeout(clipboardNotice);
  stopWatchingKeyboard?.();
});
</script>
