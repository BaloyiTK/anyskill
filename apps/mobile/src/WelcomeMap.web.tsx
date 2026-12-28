import { useEffect, useRef, useState } from "react";
import { Text } from "./Typography";
import { StyleSheet, View } from "react-native";
import type { WelcomeMapProps } from "./WelcomeMap.types";
import { skillBorderColorFor, skillDisplayNameForSeekerMap, skillIconFor } from "./WelcomeMap.types";
import { loadGoogleMaps, type GoogleMapsWindow } from "./google-maps-loader.web";

const CARD_WIDTH = 86;
const CARD_HEIGHT = 28;
const CARD_GAP_X = 8;
const CLUSTER_WIDTH = CARD_WIDTH * 2 + CARD_GAP_X;

function clusterHeight(skillCount: number) {
  const pairs = Math.ceil(skillCount / 2);
  const maxOuterRow = Math.max(0, Math.floor((pairs - 1) / 2));
  return 92 + maxOuterRow * 92;
}

export default function WelcomeMap({
  center,
  zoom,
  radiusKm,
  seekerLocation,
  markers,
  selectedMarkerId,
  onSelectMarker,
}: WelcomeMapProps) {
  const mapElement = useRef<HTMLDivElement | null>(null);
  const mapInstance = useRef<any>(null);
  const markerOverlays = useRef<any[]>([]);
  const seekerOverlay = useRef<any>(null);
  const circleInstance = useRef<any>(null);
  const [mapError, setMapError] = useState("");
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    let active = true;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !mapElement.current || mapInstance.current) return;
        mapInstance.current = new google.maps.Map(mapElement.current, {
          center: { lat: center.latitude, lng: center.longitude },
          zoom,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "greedy",
        });
        setMapReady(true);
      })
      .catch((error: unknown) => {
        if (active) setMapError(error instanceof Error ? error.message : "Google Maps could not be loaded.");
      });

    return () => { active = false; };
  }, []);

  useEffect(() => {
    const map = mapInstance.current;
    const google = (window as GoogleMapsWindow).google;
    if (!mapReady || !map || !google?.maps) return;

    map.setCenter({ lat: center.latitude, lng: center.longitude });
    map.setZoom(zoom);

    markerOverlays.current.forEach((overlay) => overlay.setMap(null));
    markerOverlays.current = markers.map((marker) => {
      const selected = marker.id === selectedMarkerId;
      const overlay = new google.maps.OverlayView() as any;
      let element: HTMLDivElement | null = null;
      const height = clusterHeight(marker.skills.length);

      overlay.onAdd = () => {
        element = document.createElement("div");
        element.setAttribute("role", "button");
        element.setAttribute("tabindex", "0");
        element.setAttribute("aria-pressed", String(selected));
        element.setAttribute("aria-label", `${marker.skills.map(skillDisplayNameForSeekerMap).join(", ")} — ${marker.distanceKm.toFixed(1)} km away${selected ? " — selected" : ""}`);
        element.title = `${marker.skills.join(", ")} — ${marker.distanceKm.toFixed(1)} km away`;
        Object.assign(element.style, {
          position: "absolute",
          width: `${CLUSTER_WIDTH}px`,
          height: `${height}px`,
          transform: "translate(-50%, -50%)",
          cursor: "pointer",
          userSelect: "none",
          zIndex: selected ? "20" : "10",
          overflow: "visible",
        });

        const orderedSkills = [...marker.skills].sort(
          (a, b) => a.localeCompare(b, "en-ZA", { sensitivity: "base" }) || a.localeCompare(b, "en-ZA"),
        );
        orderedSkills.forEach((category, index) => {
          const pair = Math.floor(index / 2);
          const side = index % 2;
          const outerRow = Math.floor(pair / 2);
          const isTop = pair % 2 === 0;
          const centerY = height / 2;
          const top = isTop
            ? centerY - 46 - outerRow * 92
            : centerY + 10 + outerRow * 92;

          const card = document.createElement("div");
          Object.assign(card.style, {
            position: "absolute",
            left: `${side * (CARD_WIDTH + CARD_GAP_X)}px`,
            top: `${top}px`,
            width: `${CARD_WIDTH}px`,
            height: `${CARD_HEIGHT}px`,
            boxSizing: "border-box",
            padding: "2px 5px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: "0px",
            background: "#FFFFFF",
            border: `${selected ? 2 : 1}px solid ${skillBorderColorFor(category)}`,
            borderRadius: "5px",
            boxShadow: "0 2px 7px rgba(20, 45, 32, 0.14)",
            fontFamily: "Arial, sans-serif",
          });

          const skill = document.createElement("span");
          skill.textContent = `${skillIconFor(category)}  ${skillDisplayNameForSeekerMap(category)}`;
          Object.assign(skill.style, {
            display: "block",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            color: "#18352C",
            fontSize: "9px",
            lineHeight: "11px",
            fontWeight: "700",
          });

          const distance = document.createElement("span");
          distance.textContent = `${marker.distanceKm.toFixed(1)} km away`;
          Object.assign(distance.style, {
            color: "#687970",
            fontSize: "8px",
            lineHeight: "10px",
            fontWeight: "400",
          });
          card.append(skill, distance);
          element?.appendChild(card);
        });

        const dot = document.createElement("div");
        Object.assign(dot.style, {
          position: "absolute",
          left: `${CARD_WIDTH + CARD_GAP_X / 2 - 9}px`,
          top: `${height / 2 - 9}px`,
          width: "18px",
          height: "18px",
          boxSizing: "border-box",
          borderRadius: "50%",
          background: "#13875E",
          border: "3px solid #FFFFFF",
          boxShadow: "0 1px 6px rgba(20, 45, 32, 0.4)",
          zIndex: "3",
          pointerEvents: "none",
        });
        element.appendChild(dot);

        const select = (event: Event) => {
          event.preventDefault();
          event.stopPropagation();
          onSelectMarker(marker.id);
        };
        element.addEventListener("click", select);
        element.addEventListener("keydown", (event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") select(event);
        });
        overlay.getPanes()?.overlayMouseTarget?.appendChild(element);
      };

      overlay.draw = () => {
        if (!element) return;
        const projection = overlay.getProjection();
        const pixel = projection?.fromLatLngToDivPixel(
          new google.maps.LatLng(marker.coordinates.latitude, marker.coordinates.longitude),
        );
        if (!pixel) return;
        element.style.left = `${pixel.x}px`;
        element.style.top = `${pixel.y}px`;
      };

      overlay.onRemove = () => {
        element?.remove();
        element = null;
      };

      overlay.setMap(map);
      return overlay;
    });

    if (seekerOverlay.current) {
      seekerOverlay.current.setMap(null);
      seekerOverlay.current = null;
    }
    if (seekerLocation) {
      const overlay = new google.maps.OverlayView() as any;
      let element: HTMLDivElement | null = null;

      overlay.onAdd = () => {
        element = document.createElement("div");
        element.setAttribute("aria-label", "Your location");
        Object.assign(element.style, {
          position: "absolute",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "3px",
          pointerEvents: "none",
          userSelect: "none",
          zIndex: "1000",
          transform: "translate(-50%, -50%)",
        });

        const dot = document.createElement("div");
        Object.assign(dot.style, {
          width: "20px",
          height: "20px",
          boxSizing: "border-box",
          borderRadius: "50%",
          background: "#0066CC",
          border: "3px solid #FFFFFF",
          boxShadow: "0 1px 5px rgba(0, 35, 80, 0.55)",
        });

        const label = document.createElement("span");
        label.textContent = "YOU";
        Object.assign(label.style, {
          padding: "2px 6px",
          borderRadius: "7px",
          background: "#0066CC",
          color: "#FFFFFF",
          font: "900 9px Arial, sans-serif",
          letterSpacing: "0.4px",
          boxShadow: "0 1px 4px rgba(0, 35, 80, 0.25)",
        });

        element.append(dot, label);
        overlay.getPanes()?.overlayLayer?.appendChild(element);
      };

      overlay.draw = () => {
        if (!element) return;
        const pixel = overlay.getProjection()?.fromLatLngToDivPixel(
          new google.maps.LatLng(seekerLocation.latitude, seekerLocation.longitude),
        );
        if (!pixel) return;
        element.style.left = `${pixel.x}px`;
        element.style.top = `${pixel.y}px`;
      };

      overlay.onRemove = () => {
        element?.remove();
        element = null;
      };

      seekerOverlay.current = overlay;
      overlay.setMap(map);
    }

    if (circleInstance.current) circleInstance.current.setMap(null);
    circleInstance.current = new google.maps.Circle({
      map,
      center: { lat: center.latitude, lng: center.longitude },
      radius: radiusKm * 1000,
      fillColor: "#4CAF50",
      fillOpacity: 0.10,
      strokeColor: "#26845F",
      strokeOpacity: 0.95,
      strokeWeight: 2,
      clickable: false,
    });

    return () => {
      markerOverlays.current.forEach((overlay) => overlay.setMap(null));
      markerOverlays.current = [];
      seekerOverlay.current?.setMap(null);
      seekerOverlay.current = null;
      circleInstance.current?.setMap(null);
      circleInstance.current = null;
    };
  }, [mapReady, center.latitude, center.longitude, zoom, radiusKm, seekerLocation?.latitude, seekerLocation?.longitude, markers, selectedMarkerId, onSelectMarker]);

  return <View style={StyleSheet.absoluteFill}>
    <div
      ref={mapElement}
      role="application"
      aria-label="Map showing available skill providers near the selected location"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    />
    {mapError ? <View pointerEvents="none" style={styles.errorOverlay}>
      <Text style={styles.errorTitle}>Map unavailable</Text>
      <Text style={styles.errorText}>{mapError}</Text>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  errorOverlay: {
    position: "absolute",
    left: 12,
    right: 12,
    top: "35%",
    padding: 14,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.96)",
    alignItems: "center",
  },
  errorTitle: { color: "#0B2545", fontSize: 13, fontWeight: "900" },
  errorText: { color: "#607080", fontSize: 11, textAlign: "center", marginTop: 5 },
});
