import { useEffect, useMemo, useRef, useState } from "react";
import { Text } from "./Typography";
import { Pressable, StyleSheet, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { bearingBetween, interpolateAlongRoute, projectToRoute } from "./driving-route-marker";

type Props = {
  latitude: number;
  longitude: number;
  selectedLatitude: number | null;
  selectedLongitude: number | null;
  onSelect: (latitude: number, longitude: number) => void;
  readOnly?: boolean;
  showCoordinates?: boolean;
  showCenterMarker?: boolean;
  liveLatitude?: number | null;
  liveLongitude?: number | null;
  routeCoordinates?: Array<{ latitude: number; longitude: number }> | undefined;
  liveMarkerType?: "car";
};

function regionFor(latitude: number, longitude: number, zoom: number) {
  const latitudeDelta = Math.min(150, 360 / 2 ** zoom);
  return {
    latitude,
    longitude,
    latitudeDelta,
    longitudeDelta: Math.min(360, latitudeDelta / Math.max(0.2, Math.cos(latitude * Math.PI / 180))),
  };
}

export function MapPinPicker(p: Props) {
  const mapRef = useRef<MapView | null>(null);
  const liveMarkerRef = useRef<any>(null);
  const [liveMarkerCoordinate, setLiveMarkerCoordinate] = useState({ latitude: p.liveLatitude ?? p.latitude, longitude: p.liveLongitude ?? p.longitude });
  const previousLivePosition = useRef<{ latitude: number; longitude: number } | null>(null);
  const latestLiveCoordinate = useRef({ latitude: p.liveLatitude ?? p.latitude, longitude: p.liveLongitude ?? p.longitude });
  const liveAnimationFrame = useRef<number | null>(null);
  const lastFittedRouteKey = useRef<string | null>(null);
  const [liveHeading, setLiveHeading] = useState(0);
  const [zoom, setZoom] = useState(p.readOnly ? 11 : 14);
  const [mapCenter, setMapCenter] = useState({ latitude: p.latitude, longitude: p.longitude });
  const region = useMemo(() => regionFor(p.latitude, p.longitude, zoom), [p.latitude, p.longitude, zoom]);
  const mapProviderName = "Google Maps";

  useEffect(() => {
    if (p.liveLatitude == null || p.liveLongitude == null) {
      if (liveAnimationFrame.current != null) cancelAnimationFrame(liveAnimationFrame.current);
      liveAnimationFrame.current = null;
      previousLivePosition.current = null;
      return;
    }

    const next = { latitude: p.liveLatitude, longitude: p.liveLongitude };
    const route = p.routeCoordinates ?? [];
    const routeTarget = route.length > 1 ? projectToRoute(next, route) : null;
    const target = routeTarget?.coordinate ?? next;
    const previousGps = previousLivePosition.current;

    if (!previousGps) {
      setLiveMarkerCoordinate(target);
      latestLiveCoordinate.current = target;
      if (routeTarget) setLiveHeading(routeTarget.heading);
      previousLivePosition.current = next;
      return;
    }

    const start = latestLiveCoordinate.current;
    if (liveAnimationFrame.current != null) cancelAnimationFrame(liveAnimationFrame.current);
    const startedAt = { value: 0 };
    const durationMs = 4500;
    const animate = (timestamp: number) => {
      if (!startedAt.value) startedAt.value = timestamp;
      const progress = Math.min(1, (timestamp - startedAt.value) / durationMs);
      const eased = progress * progress * (3 - 2 * progress);
      const routePosition = route.length > 1
        ? interpolateAlongRoute(route, start, next, eased)
        : null;
      const coordinate = routePosition?.coordinate ?? {
        latitude: start.latitude + (target.latitude - start.latitude) * eased,
        longitude: start.longitude + (target.longitude - start.longitude) * eased,
      };
      setLiveMarkerCoordinate(coordinate);
      latestLiveCoordinate.current = coordinate;
      setLiveHeading(routePosition?.heading ?? bearingBetween(start, target));
      if (progress < 1) {
        liveAnimationFrame.current = requestAnimationFrame(animate);
      } else {
        liveAnimationFrame.current = null;
        latestLiveCoordinate.current = target;
        setLiveMarkerCoordinate(target);
        if (routeTarget) setLiveHeading(routeTarget.heading);
      }
    };
    previousLivePosition.current = next;
    liveAnimationFrame.current = requestAnimationFrame(animate);

    return () => {
      if (liveAnimationFrame.current != null) cancelAnimationFrame(liveAnimationFrame.current);
      liveAnimationFrame.current = null;
    };
  }, [p.liveLatitude, p.liveLongitude, p.routeCoordinates]);

  useEffect(() => {
    if (p.routeCoordinates && p.routeCoordinates.length > 1) {
      const last = p.routeCoordinates[p.routeCoordinates.length - 1];
      if (last) {
        const routeKey = `${last.latitude.toFixed(6)},${last.longitude.toFixed(6)}`;
        if (lastFittedRouteKey.current !== routeKey) {
          mapRef.current?.fitToCoordinates(p.routeCoordinates, { edgePadding: { top: 38, right: 38, bottom: 38, left: 38 }, animated: true });
          lastFittedRouteKey.current = routeKey;
        }
      }
      return;
    }
    if (p.liveLatitude != null && p.liveLongitude != null && p.selectedLatitude != null && p.selectedLongitude != null) {
      mapRef.current?.fitToCoordinates([
        { latitude: p.liveLatitude, longitude: p.liveLongitude },
        { latitude: p.selectedLatitude, longitude: p.selectedLongitude },
      ], { edgePadding: { top: 42, right: 42, bottom: 42, left: 42 }, animated: true });
      return;
    }
    mapRef.current?.animateToRegion(region, 250);
  }, [region.latitude, region.longitude, region.latitudeDelta, region.longitudeDelta, p.liveLatitude, p.liveLongitude, p.selectedLatitude, p.selectedLongitude, p.routeCoordinates]);

  const changeZoom = (delta: number) => setZoom((current) => Math.max(3, Math.min(19, current + delta)));

  return <View style={styles.wrap}>
    <View style={styles.map}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={region}
        provider={PROVIDER_GOOGLE}
        mapType="standard"
        toolbarEnabled={false}
        showsCompass
        showsScale
        zoomEnabled
        scrollEnabled
        onRegionChangeComplete={(nextRegion) => setMapCenter({ latitude: nextRegion.latitude, longitude: nextRegion.longitude })}
        onPress={(event) => {
          if (!p.readOnly) {
            const { latitude, longitude } = event.nativeEvent.coordinate;
            p.onSelect(latitude, longitude);
          }
        }}
      >
        {p.selectedLatitude != null && p.selectedLongitude != null ? (
          <Marker
            coordinate={{ latitude: p.selectedLatitude, longitude: p.selectedLongitude }}
            title="Job location"
            description="Selected service location"
            pinColor="#207E52"
          />
        ) : null}
        {p.routeCoordinates && p.routeCoordinates.length > 1 ? (
          <Polyline coordinates={p.routeCoordinates} strokeColor="#207E52" strokeWidth={5} lineCap="round" lineJoin="round" />
        ) : null}
        {p.liveLatitude != null && p.liveLongitude != null ? (
          <Marker ref={liveMarkerRef} coordinate={liveMarkerCoordinate} rotation={p.liveMarkerType === "car" ? liveHeading : 0} flat={p.liveMarkerType === "car"} title={p.liveMarkerType === "car" ? "Driver live location" : "Provider live location"} description="Live position shared by your selected Provider" anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            {p.liveMarkerType === "car" ? <View style={styles.carMarker}><View style={styles.carBody}><View style={styles.carFrontGlass} /><View style={styles.carRearGlass} /><View style={styles.carFrontLightLeft} /><View style={styles.carFrontLightRight} /></View></View> : <View style={styles.currentDot} />}
          </Marker>
        ) : null}
        {p.showCenterMarker ? (
          <Marker
            coordinate={{ latitude: p.latitude, longitude: p.longitude }}
            title="Your current location"
            description="Provider live location"
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <View style={styles.currentDot} />
          </Marker>
        ) : null}
      </MapView>
      <View style={styles.zoom}>
        <Pressable accessibilityRole="button" accessibilityLabel="Zoom in" accessibilityState={{ disabled: zoom >= 19 }} disabled={zoom >= 19} onPress={() => changeZoom(1)} style={styles.zoomButton}><Text style={styles.zoomText}>+</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Zoom out" accessibilityState={{ disabled: zoom <= 3 }} disabled={zoom <= 3} onPress={() => changeZoom(-1)} style={styles.zoomButton}><Text style={styles.zoomText}>−</Text></Pressable>
      </View>
    </View>
    {!p.readOnly ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="Select the center of the map as the job location"
      accessibilityHint="Moves the selected location to the current center of the map. You can pan the map first."
      onPress={() => p.onSelect(mapCenter.latitude, mapCenter.longitude)}
      style={styles.selectCenterButton}
    >
      <Text style={styles.selectCenterButtonText}>Use map center as location</Text>
    </Pressable> : null}
    <Text style={styles.help}>{p.liveLatitude != null ? `${mapProviderName} · Car icon: Driver's live location. Pin: service destination.` : p.routeCoordinates?.length ? `${mapProviderName} · Green line: driving route. Pin: service destination.` : p.readOnly ? `${mapProviderName} · Blue dot: your current location. Pin: the job location.` : `${mapProviderName} · Tap the map to place the job-location pin. Use + / − to change zoom.`}</Text>
    {p.showCoordinates === false ? null : p.selectedLatitude != null && p.selectedLongitude != null
      ? <Text style={styles.coords}>Selected pin: {p.selectedLatitude.toFixed(6)}, {p.selectedLongitude.toFixed(6)}</Text>
      : <Text style={styles.coords}>No pin selected yet.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginTop: 10, marginBottom: 12 },
  map: { height: 230, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: "#DDE5DF", backgroundColor: "#DDE5DF" },
  currentDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: "#0066CC", borderWidth: 3, borderColor: "#FFFFFF", elevation: 4 },
  carMarker: { width: 24, height: 38, alignItems: "center", justifyContent: "center" },
  carBody: { width: 20, height: 34, borderRadius: 7, borderWidth: 1.5, borderColor: "#FFFFFF", backgroundColor: "#191F1C", alignItems: "center", justifyContent: "center", elevation: 3 },
  carFrontGlass: { position: "absolute", top: 6, width: 13, height: 8, borderRadius: 3, backgroundColor: "#B9D7DF", borderWidth: 0.7, borderColor: "#FFFFFF" },
  carRearGlass: { position: "absolute", bottom: 6, width: 13, height: 7, borderRadius: 2, backgroundColor: "#59645E", borderWidth: 0.7, borderColor: "#FFFFFF" },
  carFrontLightLeft: { position: "absolute", top: 2, left: 3, width: 4, height: 2, borderRadius: 1, backgroundColor: "#F7F2D5" },
  carFrontLightRight: { position: "absolute", top: 2, right: 3, width: 4, height: 2, borderRadius: 1, backgroundColor: "#F7F2D5" },
  zoom: { position: "absolute", right: 9, top: 9, gap: 5 },
  zoomButton: { width: 48, height: 48, borderRadius: 10, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", elevation: 3 },
  zoomText: { color: "#191F1C", fontSize: 22, fontWeight: "700", lineHeight: 25 },
  selectCenterButton: { minHeight: 48, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#207E52", borderRadius: 10, backgroundColor: "#FFFFFF", marginTop: 8, paddingHorizontal: 12 },
  selectCenterButtonText: { color: "#207E52", fontSize: 12, fontWeight: "800" },
  help: { color: "#59645E", fontSize: 11, lineHeight: 16, marginTop: 6 },
  coords: { color: "#207E52", fontSize: 11, fontWeight: "700", marginTop: 5 },
});
