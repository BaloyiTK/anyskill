import { useEffect, useState } from "react";
import { Text } from "./Typography";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import DateTimePicker from "@expo/ui/community/datetime-picker";

type Props = {
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
};

const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromIsoDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return value && year && month && day
    ? new Date(year, month - 1, day, 12, 0, 0, 0)
    : new Date();
};

export function DatePickerField({ value = "", onChange, disabled = false, placeholder = "Select expiry date" }: Props) {
  const [visible, setVisible] = useState(false);
  const [draftDate, setDraftDate] = useState(() => fromIsoDate(value));

  useEffect(() => {
    if (visible) setDraftDate(fromIsoDate(value));
  }, [visible, value]);

  const open = () => {
    if (!disabled) {
      setDraftDate(fromIsoDate(value));
      setVisible(true);
    }
  };

  const clear = () => {
    onChange("");
    setVisible(false);
  };

  return (
    <View style={styles.wrapper}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={value ? `Expiry date ${value}. Change date` : placeholder}
        accessibilityHint="Opens the device date picker"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={open}
        style={[styles.field, disabled && styles.disabled]}
      >
        <Text style={[styles.value, !value && styles.placeholder]}>{value || placeholder}</Text>
        <Text style={styles.icon}>▦</Text>
      </Pressable>
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear expiry date" onPress={clear} disabled={disabled} style={styles.clearInline}>
          <Text style={styles.clearText}>Clear</Text>
        </Pressable>
      ) : null}

      {Platform.OS === "android" && visible ? (
        <DateTimePicker
          value={draftDate}
          mode="date"
          presentation="dialog"
          accentColor="#207E52"
          positiveButton={{ label: "Select" }}
          negativeButton={{ label: "Cancel" }}
          onValueChange={(_event, date) => {
            onChange(toIsoDate(date));
            setVisible(false);
          }}
          onDismiss={() => setVisible(false)}
        />
      ) : null}

      {Platform.OS === "ios" ? (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={() => setVisible(false)}>
          <View style={styles.backdrop}>
            <View style={styles.sheet}>
              <View style={styles.header}>
                <Text style={styles.title}>Select expiry date</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close date picker" onPress={() => setVisible(false)} style={styles.action}>
                  <Text style={styles.close}>×</Text>
                </Pressable>
              </View>
              <DateTimePicker
                value={draftDate}
                mode="date"
                display="inline"
                accentColor="#207E52"
                themeVariant="light"
                onValueChange={(_event, date) => setDraftDate(date)}
              />
              <View style={styles.footer}>
                <Pressable accessibilityRole="button" onPress={clear} style={styles.action}>
                  <Text style={styles.clearText}>No expiry date</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => { onChange(toIsoDate(draftDate)); setVisible(false); }} style={[styles.action, styles.doneButton]}>
                  <Text style={styles.doneText}>Done</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 6 },
  field: { minHeight: 48, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 10, paddingHorizontal: 11, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  disabled: { opacity: 0.55 },
  value: { color: "#191F1C", fontSize: 12, fontWeight: "600" },
  placeholder: { color: "#59645E", fontWeight: "400" },
  icon: { color: "#207E52", fontSize: 17 },
  clearInline: { minHeight: 40, alignSelf: "flex-end", justifyContent: "center", paddingHorizontal: 8 },
  clearText: { color: "#207E52", fontSize: 12, fontWeight: "800" },
  backdrop: { flex: 1, backgroundColor: "rgba(5, 23, 31, 0.52)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 28, gap: 12 },
  header: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: "#191F1C", fontSize: 16, fontWeight: "900" },
  action: { minHeight: 48, minWidth: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 10 },
  close: { color: "#59645E", fontSize: 26, lineHeight: 30 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: "#DDE5DF", paddingTop: 8 },
  doneButton: { backgroundColor: "#207E52", borderRadius: 10 },
  doneText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
});
