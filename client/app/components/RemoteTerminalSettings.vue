<template>
  <!-- The terminal's settings (docs/screen.md, 「A terminal tab」), each applied and kept as it is chosen. -->
  <SettingsDialog v-model:open="open" :title="$t('remote.title.terminal_settings')" :content="{ onCloseAutoFocus: closeAutoFocus }">
    <SettingsGroup :title="$t('remote.title.settings_screen')">
      <SettingsRow :label="$t('remote.label.font_size')">
        <ChoiceSelect
          :model-value="fontSize.current.value"
          :items="fontSizes"
          value-key="value"
          class="w-28"
          :aria-label="$t('remote.label.font_size')"
          @update:model-value="fontSize.select"
        />
      </SettingsRow>
      <SettingsRow :label="$t('remote.label.padding')">
        <ChoiceSelect
          :model-value="padding.current.value"
          :items="paddings"
          value-key="value"
          class="w-28"
          :aria-label="$t('remote.label.padding')"
          @update:model-value="padding.select"
        />
      </SettingsRow>
      <SettingsRow :label="$t('remote.label.extra_keys')">
        <USwitch :model-value="extraKeysShown" :aria-label="$t('remote.label.extra_keys')" @update:model-value="extraKeys.choose" />
      </SettingsRow>
    </SettingsGroup>

    <SettingsGroup :title="$t('remote.title.settings_clipboard')">
      <SettingsRow v-for="flag in FLAGS" :key="flag.key" :label="$t(flag.label)">
        <USwitch
          :model-value="settings.current.value[flag.key]"
          :aria-label="$t(flag.label)"
          @update:model-value="(on: boolean) => settings.change({ [flag.key]: on })"
        />
      </SettingsRow>
    </SettingsGroup>

    <SettingsGroup :title="$t('remote.title.settings_mouse')">
      <SettingsRow :label="$t('remote.label.right_click')">
        <SettingsSegment
          :model-value="settings.current.value.rightClick"
          :items="rightClicks"
          :label="$t('remote.label.right_click')"
          @update:model-value="(action: string) => settings.change({ rightClick: action as RightClickAction })"
        />
      </SettingsRow>
      <SettingsRow :label="$t('remote.label.middle_click')">
        <SettingsSegment
          :model-value="settings.current.value.middleClick"
          :items="middleClicks"
          :label="$t('remote.label.middle_click')"
          @update:model-value="(action: string) => settings.change({ middleClick: action as MiddleClickAction })"
        />
      </SettingsRow>
    </SettingsGroup>
  </SettingsDialog>
</template>

<script setup lang="ts">
import {
  TERMINAL_FONT_SIZES,
  TERMINAL_PADDINGS,
  claimTerminalKeyboard,
  useTerminalExtraKeys,
  useTerminalFontSize,
  useTerminalPadding
} from "../domain/remote/terminal-hub";
import { MIDDLE_CLICK_ACTIONS, RIGHT_CLICK_ACTIONS, useTerminalSettings } from "../domain/remote/terminal-settings";
import { useNarrow } from "bmo-ui/app/domain/screen";

import type { MiddleClickAction, RightClickAction } from "../domain/remote/terminal-settings";

const FLAGS = [
  { key: "copyOnSelect", label: "remote.label.copy_on_select" },
  { key: "stripTrailingSpaces", label: "remote.label.strip_trailing_spaces" },
  { key: "confirmPaste", label: "remote.label.confirm_paste" }
] as const;

const open = defineModel<boolean>("open", { default: false });

const { t } = useI18n();
const fontSize = useTerminalFontSize();
const padding = useTerminalPadding();
const extraKeys = useTerminalExtraKeys();
const settings = useTerminalSettings();

// No choice of the extra keys follows the screen's width.
const narrow = useNarrow();
const extraKeysShown = computed(() => extraKeys.choice.value ?? narrow.value);

onMounted(() => extraKeys.restore());

// The keyboard goes back to the shown terminal rather than to the menu's button.
function closeAutoFocus(event: Event): void {
  if (claimTerminalKeyboard()) event.preventDefault();
}

const fontSizes = TERMINAL_FONT_SIZES.map((size) => ({ value: size, label: `${size}px` }));
const paddings = TERMINAL_PADDINGS.map((size) => ({ value: size, label: `${size}px` }));
const rightClicks = computed(() => RIGHT_CLICK_ACTIONS.map((value) => ({ value, label: t(`remote.label.click_${value}`) })));
const middleClicks = computed(() => MIDDLE_CLICK_ACTIONS.map((value) => ({ value, label: t(`remote.label.click_${value}`) })));
</script>
