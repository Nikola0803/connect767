import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { EquirectangularReflectionMapping, LinearSRGBColorSpace } from "three";
import { RGBELoader } from "three-stdlib";
import ProductLighting from "./ProductLighting";

const { scene, texture, useLoader } = vi.hoisted(() => {
  const texture = {};
  return {
    scene: { environment: null, environmentIntensity: 1 },
    texture,
    useLoader: vi.fn(() => texture),
  };
});

vi.mock("@react-three/fiber", () => ({
  useThree: (select) => select({ scene }),
  useLoader,
}));

it("applies the original garment presets and restores the scene after unmount", () => {
  const lighting = render(<ProductLighting uniform />);
  expect(useLoader).toHaveBeenLastCalledWith(RGBELoader, expect.stringMatching(/\/studio_small_03_1k\.hdr$/));
  expect(scene.environment).toBe(texture);
  expect(scene.environmentIntensity).toBe(0.62);
  expect(texture).toMatchObject({ mapping: EquirectangularReflectionMapping, colorSpace: LinearSRGBColorSpace });

  lighting.rerender(<ProductLighting uniform={false} />);
  expect(useLoader).toHaveBeenLastCalledWith(RGBELoader, expect.stringMatching(/\/potsdamer_platz_1k\.hdr$/));
  expect(scene.environmentIntensity).toBe(0.35);
  lighting.unmount();
  expect(scene.environment).toBeNull();
  expect(scene.environmentIntensity).toBe(1);
});
