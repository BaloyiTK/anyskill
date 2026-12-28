import { useEffect, useMemo, useState } from "react";
import { Text } from "./Typography";
import { Modal, Pressable, StyleSheet, View } from "react-native";

type Props = {
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
};

const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const weekDays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function DatePickerField({ value = "", onChange, disabled = false, placeholder = "Select expiry date" }: Props) {
  const [visible, setVisible] = useState(false);
  const [month, setMonth] = useState(() => {
    const parsed = value ? new Date(`${value}T12:00:00`) : new Date();
    return new Date(parsed.getFullYear(), parsed.getMonth(), 1);
  });

  useEffect(() => {
    if (!visible) return;
    const parsed = value ? new Date(`${value}T12:00:00`) : new Date();
    if (Number.isFinite(parsed.getTime())) setMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
  }, [visible, value]);

  const cells = useMemo(() => {
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  }, [month]);

  const changeMonth = (amount: number) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1));

  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={value ? `Expiry date ${value}` : placeholder} disabled={disabled} onPress={() => setVisible(true)} style={[styles.field, disabled && styles.disabled]}>
        <Text style={[styles.value, !value && styles.placeholder]}>{value || placeholder}</Text>
        <Text style={styles.icon}>▦</Text>
      </Pressable>
      <Modal visible={visible} transparent animationType="slide" onRequestClose={() => setVisible(false)}>
        <View style={styles.backdrop}>
          <View style={styles.modal}>
            <View style={styles.header}>
              <Text style={styles.title}>Select expiry date</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close date picker" onPress={() => setVisible(false)} style={styles.sheetAction}><Text style={styles.close}>×</Text></Pressable>
            </View>
            <View style={styles.monthHeader}>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => changeMonth(-1)} style={styles.nav}><Text style={styles.navText}>‹</Text></Pressable>
              <Text style={styles.monthTitle}>{monthNames[month.getMonth()]} {month.getFullYear()}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => changeMonth(1)} style={styles.nav}><Text style={styles.navText}>›</Text></Pressable>
            </View>
            <View style={styles.grid}>
              {weekDays.map((day) => <View key={day} style={styles.cell}><Text style={styles.weekDay}>{day}</Text></View>)}
              {cells.map((day, index) => {
                if (day === null) return <View key={`blank-${index}`} style={styles.cell} />;
                const date = toIsoDate(new Date(month.getFullYear(), month.getMonth(), day));
                const selected = date === value;
                return <Pressable key={date} accessibilityRole="button" accessibilityLabel={new Date(date + "T12:00:00").toLocaleDateString(undefined, { dateStyle: "full" })} accessibilityState={{ selected }} onPress={() => { onChange(date); setVisible(false); }} style={[styles.cell, styles.dayCell, selected && styles.selectedDay]}><Text style={[styles.dayText, selected && styles.selectedDayText]}>{day}</Text></Pressable>;
              })}
            </View>
            <View style={styles.footer}>
              <Pressable accessibilityRole="button" accessibilityLabel="No expiry date" onPress={() => { onChange(""); setVisible(false); }} style={styles.sheetAction}><Text style={styles.clear}>No expiry date</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Cancel date selection" onPress={() => setVisible(false)} style={styles.sheetAction}><Text style={styles.cancel}>Cancel</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 48, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 10, paddingHorizontal: 11, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  disabled: { opacity: 0.55 },
  value: { color: "#191F1C", fontSize: 12, fontWeight: "600" },
  placeholder: { color: "#59645E", fontWeight: "400" },
  icon: { color: "#207E52", fontSize: 17 },
  backdrop: { flex: 1, backgroundColor: "rgba(5, 23, 31, 0.52)", justifyContent: "flex-end", padding: 0 },
  modal: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 30, gap: 16 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: "#191F1C", fontSize: 16, fontWeight: "900" },
  sheetAction: { minHeight: 48, justifyContent: "center", paddingHorizontal: 8 },
  close: { color: "#59645E", fontSize: 26, lineHeight: 28, paddingHorizontal: 4 },
  monthHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthTitle: { color: "#191F1C", fontSize: 14, fontWeight: "800" },
  nav: { width: 48, height: 48, borderRadius: 8, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center" },
  navText: { color: "#207E52", fontSize: 24, lineHeight: 26 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: "14.2857%", minHeight: 48, alignItems: "center", justifyContent: "center" },
  weekDay: { color: "#59645E", fontSize: 11, fontWeight: "800" },
  dayCell: { borderRadius: 9 },
  selectedDay: { backgroundColor: "#207E52" },
  dayText: { color: "#191F1C", fontSize: 12, fontWeight: "600" },
  selectedDayText: { color: "#FFFFFF", fontWeight: "900" },
  footer: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderTopWidth: 1, borderTopColor: "#DDE5DF", paddingTop: 12 },
  clear: { color: "#207E52", fontSize: 11, fontWeight: "800" },
  cancel: { color: "#59645E", fontSize: 11, fontWeight: "800" },
});
