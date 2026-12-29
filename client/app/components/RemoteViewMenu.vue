<template>
  <!-- What is done with the shown view and how it is shown, as one menu (docs/screen.md):
       the whole window and a window of its own first, then the view's own settings. On a touch screen
       a keyboard button stands beside it over a terminal and over the desktop, since a menu would take
       focus from the view before the keyboard could be raised in it. -->
  <div class="flex shrink-0 items-center gap-1">
    <UTooltip v-if="touch" :text="$t('remote.action.keyboard_show')">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        square
        icon="i-material-symbols-keyboard-outline"
        :aria-label="$t('remote.action.keyboard_show')"
        :disabled="props.view === 'desktop' && status !== 'connected'"
        @pointerdown.prevent
        @click="raiseKeyboard()"
      />
    </UTooltip>

    <UDropdownMenu :items="menu" :content="content">
      <UTooltip :text="$t('common.action.more')">
        <UButton color="neutral" variant="ghost" size="sm" square icon="i-material-symbols-more-vert" :aria-label="$t('common.action.more')" />
      </UTooltip>
    </UDropdownMenu>

    <RemoteTerminalSettings v-if="props.view === 'terminal'" v-model:open="settingsOpen" />
  </div>
</template>

<script setup lang="ts">
import { DESKTOP_QUALITY_CHOICES, DESKTOP_SIZE_CHOICES, DESKTOP_TOUCH_CHOICES, useRemoteDesktop } from "../domain/remote/desktop-hub";
import { claimTerminalKeyboard, raiseTerminalKeyboard } from "../domain/remote/terminal-hub";
import { TOUCH_QUERY } from "bmo-ui/app/domain/prompt";
import { useNarrow } from "bmo-ui/app/domain/screen";

import type { BarAction } from "bmo-ui/app/domain/tabs";
import type { DropdownMenuItem } from "@nuxt/ui";

interface Props {
  // Which kind of view is shown; its settings are the menu's lower part.
  view: "desktop" | "terminal";
  // What the screen offers to do with the view: the whole window, a window of its own.
  views?: readonly BarAction[];
}

const props = withDefaults(defineProps<Props>(), { views: () => [] });

const touch = useNarrow(TOUCH_QUERY);
const { t } = useI18n();
const { settings, setSettings, status, showKeyboard } = useRemoteDesktop();
const settingsOpen = ref(false);

// A menu that has gone gives focus back to the button that opened it, and over a terminal that is
// the wrong place for it: the keyboard's home on that view is the terminal, and a key pressed next
// would otherwise reach the page instead of the shell. So the terminal is asked for it first, and
// only where it takes it is the return called off. Over the desktop no terminal is shown, nothing
// is taken, and the return stands. A menu closing for the settings window leaves focus to the window.
function closeAutoFocus(event: Event): void {
  if (settingsOpen.value || claimTerminalKeyboard()) event.preventDefault();
}

// The phone's keyboard goes into the shown view: the desktop's own input, or the shown terminal.
function raiseKeyboard(): void {
  if (props.view === "desktop") showKeyboard();
  else raiseTerminalKeyboard();
}

const content = { align: "end" as const, collisionPadding: 12, onCloseAutoFocus: closeAutoFocus };

function choices<V>(list: readonly { value: V; label: string }[], current: V, pick: (value: V) => void): DropdownMenuItem[] {
  return list.map((one) => ({ label: t(one.label), type: "checkbox" as const, checked: current === one.value, onSelect: () => pick(one.value) }));
}

const desktopItems = computed<DropdownMenuItem[]>(() => [
  ...(touch.value
    ? [
        {
          label: t("remote.label.input_mode"),
          icon: settings.value.touchMode === "pointer" ? "i-material-symbols-arrow-selector-tool-outline" : "i-material-symbols-touch-app-outline",
          children: choices(DESKTOP_TOUCH_CHOICES, settings.value.touchMode, (touchMode) => setSettings({ touchMode }))
        }
      ]
    : []),
  {
    label: t("remote.label.resolution"),
    icon: "i-material-symbols-aspect-ratio-outline",
    children: choices(DESKTOP_SIZE_CHOICES, settings.value.size, (size) => setSettings({ size }))
  },
  {
    label: t("remote.label.quality"),
    icon: "i-material-symbols-high-quality-outline",
    children: choices(DESKTOP_QUALITY_CHOICES, settings.value.quality, (quality) => setSettings({ quality }))
  }
]);

const terminalItems = computed<DropdownMenuItem[]>(() => [
  {
    label: t("remote.title.terminal_settings"),
    icon: "i-material-symbols-settings-outline",
    onSelect: () => {
      settingsOpen.value = true;
    }
  }
]);

const menu = computed<DropdownMenuItem[][]>(() => {
  const views = props.views.map((view) => ({ label: view.label, icon: view.icon, onSelect: () => view.onSelect() }));
  const own = props.view === "desktop" ? desktopItems.value : terminalItems.value;

  return views.length > 0 ? [views, own] : [own];
});
</script>
