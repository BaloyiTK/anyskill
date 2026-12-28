import { useEffect, useMemo, useRef } from "react";
import { Text } from "./Typography";
import { StyleSheet, View } from "react-native";
import MapView, { Circle, Marker, PROVIDER_GOOGLE } from "react-native-maps";
import type { WelcomeMapProps } from "./WelcomeMap.types";
import { skillBorderColorFor, skillDisplayNameForSeekerMap, skillIconFor } from "./WelcomeMap.types";

const CARD_WIDTH = 86;
const CARD_HEIGHT = 28;
const CARD_GAP_X = 8;

function clusterHeight(skillCount: number) {
  const pairs = Math.ceil(skillCount / 2);
  const maxOuterRow = Math.max(0, Math.floor((pairs - 1) / 2));
  return 92 + maxOuterRow * 92;
}

function regionFor(center: WelcomeMapProps["center"], zoom: number) {
  const latitudeDelta = Math.min(150, 360 / 2 ** zoom);
  return {
    ...center,
    latitudeDelta,
    longitudeDelta: Math.min(360, latitudeDelta / Math.max(0.2, Math.cos(center.latitude * Math.PI / 180))),
  };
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
  const mapRef = useRef<MapView | null>(null);
  const region = useMemo(() => regionFor(center, zoom), [center.latitude, center.longitude, zoom]);

  useEffect(() => {
    mapRef.current?.animateToRegion(region, 250);
  }, [region.latitude, region.longitude, region.latitudeDelta, region.longitudeDelta]);

  return <MapView
    ref={mapRef}
    style={StyleSheet.absoluteFill}
    accessibilityLabel="Map of nearby Service Providers"
    initialRegion={region}
    provider={PROVIDER_GOOGLE}
    mapType="standard"
    showsCompass
    showsScale
    toolbarEnabled={false}
    onPress={() => onSelectMarker(null)}
  >
    <Circle
      center={center}
      radius={radiusKm * 1000}
      fillColor="rgba(76,175,80,0.10)"
      strokeColor="#26845F"
      strokeWidth={2}
    />
    {seekerLocation ? (
      <Marker coordinate={seekerLocation} title="Your location" description="Your current position" pinColor="#0066CC" />
    ) : null}
    {markers.map((marker) => {
      const height = clusterHeight(marker.skills.length);
      const centerY = height / 2;
      return (
        <Marker
          key={marker.id}
          identifier={marker.id}
          coordinate={marker.coordinates}
          accessibilityLabel={marker.skills.map(skillDisplayNameForSeekerMap).join(", ") + ". " + marker.distanceKm.toFixed(1) + " kilometres away" + (marker.id === selectedMarkerId ? ". Selected provider" : "")}
          accessibilityHint="Double tap to view this provider."
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={marker.id === selectedMarkerId ? 100 : 1}
          onPress={() => onSelectMarker(marker.id)}
          tracksViewChanges
        >
          <View style={[styles.cluster, { height }]} collapsable={false}>
            {[...marker.skills].sort(
              (a, b) => a.localeCompare(b, "en-ZA", { sensitivity: "base" }) || a.localeCompare(b, "en-ZA"),
            ).map((category, index) => {
              const pair = Math.floor(index / 2);
              const side = index % 2;
              const outerRow = Math.floor(pair / 2);
              const isTop = pair % 2 === 0;
              const top = isTop
                ? centerY - 46 - outerRow * 92
                : centerY + 10 + outerRow * 92;
              return (
                <View
                  key={`${marker.id}-${category}-${index}`}
                  style={[styles.skillCard, {
                    left: side * (CARD_WIDTH + CARD_GAP_X),
                    top,
                    borderColor: skillBorderColorFor(category),
                    borderWidth: marker.id === selectedMarkerId ? 2 : 1,
                  }]}
                >
                  <Text numberOfLines={1} style={styles.skillText}>
                    <Text style={styles.skillIcon}>{skillIconFor(category)} </Text>{skillDisplayNameForSeekerMap(category)}
                  </Text>
                  <Text style={styles.distanceText}>{marker.distanceKm.toFixed(1)} km away</Text>
                </View>
              );
            })}
            <View style={[styles.locationDot, { left: CARD_WIDTH + CARD_GAP_X / 2 - 9, top: centerY - 9 }]} />
          </View>
        </Marker>
      );
    })}
  </MapView>;
}

const styles = StyleSheet.create({
  cluster: {
    width: CARD_WIDTH * 2 + CARD_GAP_X,
    position: "relative",
    overflow: "visible",
  },
  skillCard: {
    position: "absolute",
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: "#DCE5DF",
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    gap: 0,
    shadowColor: "#142D20",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    elevation: 3,
  },
  skillText: {
    color: "#18352C",
    fontSize: 9,
    lineHeight: 11,
    fontWeight: "700",
  },
  skillIcon: {
    fontSize: 10,
  },
  distanceText: {
    color: "#687970",
    fontSize: 8,
    lineHeight: 10,
    fontWeight: "400",
  },
  locationDot: {
    position: "absolute",
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#13875E",
    borderWidth: 3,
    borderColor: "#FFFFFF",
    zIndex: 5,
    shadowColor: "#142D20",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 3,
    elevation: 5,
  },
});
