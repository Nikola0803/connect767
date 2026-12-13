import { useLayoutEffect } from "react";
import { useLoader, useThree } from "@react-three/fiber";
import { EquirectangularReflectionMapping, LinearSRGBColorSpace } from "three";
import { RGBELoader } from "three-stdlib";

// These are the same HDR maps used by the prior Drei studio and city presets.
const lightingRoot = "https://raw.githack.com/pmndrs/drei-assets/456060a26bbeb8fdf79326f224b6d99b8bcce736/hdri/";

export default function ProductLighting({ uniform }) {
  const scene = useThree((state) => state.scene);
  const texture = useLoader(RGBELoader, lightingRoot + (uniform ? "studio_small_03_1k.hdr" : "potsdamer_platz_1k.hdr"));

  useLayoutEffect(() => {
    const previousEnvironment = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    texture.mapping = EquirectangularReflectionMapping;
    texture.colorSpace = LinearSRGBColorSpace;
    scene.environment = texture;
    scene.environmentIntensity = uniform ? 0.62 : 0.35;
    return () => {
      scene.environment = previousEnvironment;
      scene.environmentIntensity = previousIntensity;
    };
  }, [scene, texture, uniform]);

  return null;
}
