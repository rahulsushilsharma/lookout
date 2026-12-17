// Bundle entry for assets/three.min.js (bun run three). Export only what scene.js uses so the bundle tree-shakes.
export {
  WebGLRenderer, Scene, PerspectiveCamera, Color, Fog, HemisphereLight, DirectionalLight,
  Mesh, CylinderGeometry, OctahedronGeometry, MeshStandardMaterial, Sprite, SpriteMaterial,
  CanvasTexture, Raycaster, Vector2, Group, RingGeometry, MeshBasicMaterial, DoubleSide,
  SphereGeometry, BoxGeometry, Line, LineBasicMaterial, BufferGeometry, Vector3,
} from "three";
export { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
