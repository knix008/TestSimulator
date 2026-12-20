// The points of a volume's file in the 3D view: dots in Wireframe, lit balls in the other shadings.
import * as THREE from 'three';
import { ballFor, eachPoint, volumePoints } from '../core/volumepoints.js';

const shapes = new Map();
function ballGeometry(count) {
  const ball = ballFor(count);
  if (shapes.has(ball)) return shapes.get(ball);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(ball.verts.flat(), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(ball.normals.flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(ball.verts.flatMap(() => [0, 0]), 2));
  g.setIndex(ball.faces.flat());
  shapes.set(ball, g);
  return g;
}
const dots = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, color: 0x101010 });
const tintedDots = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true });

/** What shows a volume's points, or null when it has none. Without a material: dots. */
export function pointCloudView(obj, frame, world, material) {
  const cloud = volumePoints(obj, frame);
  if (!cloud) return null;
  if (!material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(cloud.position, 3));
    if (cloud.colour) g.setAttribute('color', new THREE.BufferAttribute(cloud.colour, 3));
    const points = new THREE.Points(g, cloud.colour ? tintedDots : dots);
    points.applyMatrix4(world);
    points.raycast = () => {};
    points.dispose = () => g.dispose();
    return points;
  }
  // Wide views of many points need no round balls.
  const balls = new THREE.InstancedMesh(ballGeometry(Math.max(cloud.count, 4001)), material, cloud.count);
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  let n = 0;
  eachPoint(cloud, world, (c, r, i) => {
    balls.setMatrixAt(n, m.makeScale(r, r, r).setPosition(...c));
    if (cloud.colour) balls.setColorAt(n, color.setRGB(...cloud.colour.subarray(i * 3, i * 3 + 3)));
    n++;
  });
  balls.count = n;
  balls.userData.instanceOf = obj.id;
  balls.frustumCulled = false;
  balls.castShadow = balls.receiveShadow = true;
  balls.raycast = () => {};
  return balls;
}
