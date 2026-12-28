import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";
import { Text as NativeText, TextInput as NativeTextInput } from "react-native";
import { designSystem } from "./design-system";

export const Text = forwardRef<ElementRef<typeof NativeText>, ComponentPropsWithoutRef<typeof NativeText>>(
  function Text({ style, ...props }, ref) {
    return <NativeText ref={ref} {...props} style={[{ fontFamily: designSystem.typography.family }, style]} />;
  },
);

export const TextInput = forwardRef<ElementRef<typeof NativeTextInput>, ComponentPropsWithoutRef<typeof NativeTextInput>>(
  function TextInput({ style, ...props }, ref) {
    return <NativeTextInput ref={ref} {...props} style={[{ fontFamily: designSystem.typography.family }, style]} />;
  },
);
