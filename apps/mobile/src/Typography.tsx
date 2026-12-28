import type { ComponentProps } from "react";
import { Text as NativeText, TextInput as NativeTextInput } from "react-native";
import { designSystem } from "./design-system";

export function Text({ style, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText {...props} style={[{ fontFamily: designSystem.typography.family }, style]} />;
}

export function TextInput({ style, ...props }: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput {...props} style={[{ fontFamily: designSystem.typography.family }, style]} />;
}
