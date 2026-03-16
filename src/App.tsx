/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

// --- Constants & Types ---
const COLORS = {
  CYAN: 0x00f2ff,
  MAGENTA: 0xff00ff,
  RED: 0xff0000,
  BLACK: 0x050505,
  GRID: 0x1a1a1a,
};

const WEAPONS = [
  { name: 'Tactical Pistol', kills: 0, fireRate: 400, speed: 1.5, color: COLORS.CYAN, spread: 0.02, damage: 25, burst: 1 },
  { name: 'Volt Rifle', kills: 5, fireRate: 100, speed: 2.0, color: 0xffff00, spread: 0.05, damage: 15, burst: 1 },
  { name: 'Pulse Shotgun', kills: 15, fireRate: 800, speed: 1.2, color: COLORS.MAGENTA, spread: 0.15, damage: 10, burst: 8 },
  { name: 'Void Sniper', kills: 30, fireRate: 1200, speed: 4.0, color: 0xffffff, spread: 0.001, damage: 100, burst: 1 },
];

interface Projectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  owner: 'player' | 'enemy';
  damage: number;
  life: number;
}

interface Enemy {
  mesh: THREE.Group;
  health: number;
  lastFire: number;
  velocity: THREE.Vector3;
}

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [gameState, setGameState] = useState({
    health: 100,
    kills: 0,
    weaponIndex: 0,
    isGameOver: false,
    isStarted: false,
  });

  // Refs for game objects to avoid re-renders
  const gameRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    player: {
      position: THREE.Vector3;
      velocity: THREE.Vector3;
      rotation: THREE.Euler;
      height: number;
      onGround: boolean;
    };
    keys: { [key: string]: boolean };
    projectiles: Projectile[];
    enemies: Enemy[];
    particles: Particle[];
    buildings: THREE.Box3[];
    lastWeaponFire: number;
    muzzleFlash: THREE.PointLight;
    joystick: { x: number; y: number; active: boolean };
    touchRotation: { x: number; y: number };
    isStarted: boolean;
    isGameOver: boolean;
    weaponIndex: number;
  }>({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000),
    renderer: null as any,
    player: {
      position: new THREE.Vector3(0, 1.7, 0),
      velocity: new THREE.Vector3(),
      rotation: new THREE.Euler(0, 0, 0, 'YXZ'),
      height: 1.7,
      onGround: true,
    },
    keys: {},
    projectiles: [],
    enemies: [],
    particles: [],
    buildings: [],
    lastWeaponFire: 0,
    muzzleFlash: new THREE.PointLight(COLORS.CYAN, 0, 10),
    joystick: { x: 0, y: 0, active: false },
    touchRotation: { x: 0, y: 0 },
    isStarted: false,
    isGameOver: false,
    weaponIndex: 0,
  });

  useEffect(() => {
    if (!containerRef.current) return;

    // Register Service Worker
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(err => console.log('SW registration failed:', err));
      });
    }

    // --- Setup ---
    const scene = gameRef.current.scene;
    const camera = gameRef.current.camera;
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(COLORS.BLACK);
    containerRef.current.appendChild(renderer.domElement);
    gameRef.current.renderer = renderer;

    // Fog
    scene.fog = new THREE.FogExp2(COLORS.BLACK, 0.015);

    // Lights
    const ambientLight = new THREE.AmbientLight(0x404040, 0.5);
    scene.add(ambientLight);

    const muzzleFlash = gameRef.current.muzzleFlash;
    scene.add(muzzleFlash);

    // Floor
    const floorGeo = new THREE.PlaneGeometry(1000, 1000);
    const floorMat = new THREE.MeshStandardMaterial({
      color: COLORS.BLACK,
      metalness: 0.8,
      roughness: 0.2,
      emissive: COLORS.GRID,
      emissiveIntensity: 0.1,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    // Grid lines for floor
    const grid = new THREE.GridHelper(1000, 100, COLORS.CYAN, COLORS.GRID);
    grid.position.y = 0.01;
    scene.add(grid);

    // --- Buildings (InstancedMesh) ---
    const buildingCount = 200;
    const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
    const buildingMat = new THREE.MeshStandardMaterial({
      color: 0x111111,
      emissive: COLORS.CYAN,
      emissiveIntensity: 0.2,
    });
    const instancedBuildings = new THREE.InstancedMesh(buildingGeo, buildingMat, buildingCount);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < buildingCount; i++) {
      const x = (Math.random() - 0.5) * 400;
      const z = (Math.random() - 0.5) * 400;
      
      // Avoid center
      if (Math.abs(x) < 10 && Math.abs(z) < 10) {
        i--;
        continue;
      }

      const w = 5 + Math.random() * 10;
      const h = 10 + Math.random() * 50;
      const d = 5 + Math.random() * 10;

      dummy.position.set(x, h / 2, z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      instancedBuildings.setMatrixAt(i, dummy.matrix);

      // Collision box
      const box = new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(x, h / 2, z),
        new THREE.Vector3(w, h, d)
      );
      gameRef.current.buildings.push(box);
    }
    scene.add(instancedBuildings);

    // --- Event Listeners ---
    const onKeyDown = (e: KeyboardEvent) => (gameRef.current.keys[e.code] = true);
    const onKeyUp = (e: KeyboardEvent) => (gameRef.current.keys[e.code] = false);
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement === renderer.domElement) {
        gameRef.current.player.rotation.y -= e.movementX * 0.002;
        gameRef.current.player.rotation.x -= e.movementY * 0.002;
        gameRef.current.player.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, gameRef.current.player.rotation.x));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);

    // --- Game Loop ---
    let lastTime = performance.now();
    const animate = () => {
      const now = performance.now();
      const delta = (now - lastTime) / 1000;
      lastTime = now;

      if (gameRef.current.isStarted && !gameRef.current.isGameOver) {
        updatePlayer(delta);
        updateEnemies(delta);
        updateProjectiles(delta);
        updateParticles(delta);
        updateMuzzleFlash(delta);
        spawnEnemies();
      }

      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    };
    animate();

    // Resize handler
    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize);

    // Cleanup
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
    };
  }, []);

  // --- Game Logic Functions ---

  const updatePlayer = (delta: number) => {
    const { player, keys, joystick, camera, buildings } = gameRef.current;

    // Apply rotation to camera
    camera.rotation.copy(player.rotation);

    // Movement
    const moveSpeed = 15;
    const inputX = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0) + joystick.x;
    const inputZ = (keys['KeyS'] ? 1 : 0) - (keys['KeyW'] ? 1 : 0) + joystick.y;

    const direction = new THREE.Vector3(inputX, 0, inputZ).normalize();
    direction.applyEuler(new THREE.Euler(0, player.rotation.y, 0));

    player.velocity.x = direction.x * moveSpeed;
    player.velocity.z = direction.z * moveSpeed;

    // Gravity
    if (!player.onGround) {
      player.velocity.y -= 30 * delta;
    } else if (keys['Space']) {
      player.velocity.y = 10;
      player.onGround = false;
    }

    // Apply velocity
    const nextPos = player.position.clone().add(player.velocity.clone().multiplyScalar(delta));

    // Collision Detection
    let collision = false;
    const playerBox = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(nextPos.x, nextPos.y, nextPos.z),
      new THREE.Vector3(0.8, 1.8, 0.8)
    );

    for (const box of buildings) {
      if (playerBox.intersectsBox(box)) {
        collision = true;
        break;
      }
    }

    if (!collision) {
      player.position.copy(nextPos);
    } else {
      player.velocity.x = 0;
      player.velocity.z = 0;
    }

    // Ground check
    if (player.position.y <= 1.7) {
      player.position.y = 1.7;
      player.velocity.y = 0;
      player.onGround = true;
    }

    camera.position.copy(player.position);
  };

  const fireWeapon = () => {
    const now = performance.now();
    const weapon = WEAPONS[gameRef.current.weaponIndex];
    if (now - gameRef.current.lastWeaponFire < weapon.fireRate) return;

    gameRef.current.lastWeaponFire = now;
    
    // Muzzle flash
    gameRef.current.muzzleFlash.intensity = 2;
    gameRef.current.muzzleFlash.position.copy(gameRef.current.player.position);

    for (let i = 0; i < weapon.burst; i++) {
      const dir = new THREE.Vector3(0, 0, -1);
      dir.applyEuler(gameRef.current.camera.rotation);
      
      // Spread
      dir.x += (Math.random() - 0.5) * weapon.spread;
      dir.y += (Math.random() - 0.5) * weapon.spread;
      dir.normalize();

      const projectileGeo = new THREE.BoxGeometry(0.1, 0.1, 1.0);
      const projectileMat = new THREE.MeshBasicMaterial({ color: weapon.color });
      const mesh = new THREE.Mesh(projectileGeo, projectileMat);
      mesh.position.copy(gameRef.current.player.position);
      mesh.quaternion.copy(gameRef.current.camera.quaternion);

      gameRef.current.projectiles.push({
        mesh,
        velocity: dir.multiplyScalar(weapon.speed * 100),
        owner: 'player',
        damage: weapon.damage,
        life: 2,
      });
      gameRef.current.scene.add(mesh);
    }
  };

  const updateProjectiles = (delta: number) => {
    const { projectiles, scene, enemies, buildings, player } = gameRef.current;

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.mesh.position.add(p.velocity.clone().multiplyScalar(delta));
      p.life -= delta;

      let hit = false;

      // Hit buildings
      const pBox = new THREE.Box3().setFromObject(p.mesh);
      for (const b of buildings) {
        if (pBox.intersectsBox(b)) {
          hit = true;
          createExplosion(p.mesh.position, COLORS.CYAN, 5);
          break;
        }
      }

      // Hit enemies
      if (!hit && p.owner === 'player') {
        for (let j = enemies.length - 1; j >= 0; j--) {
          const e = enemies[j];
          const eBox = new THREE.Box3().setFromObject(e.mesh);
          if (pBox.intersectsBox(eBox)) {
            e.health -= p.damage;
            hit = true;
            createExplosion(p.mesh.position, COLORS.MAGENTA, 10);
            if (e.health <= 0) {
              scene.remove(e.mesh);
              enemies.splice(j, 1);
              setGameState(prev => {
                const newKills = prev.kills + 1;
                let newWeapon = prev.weaponIndex;
                if (newKills >= WEAPONS[3].kills) newWeapon = 3;
                else if (newKills >= WEAPONS[2].kills) newWeapon = 2;
                else if (newKills >= WEAPONS[1].kills) newWeapon = 1;
                
                gameRef.current.weaponIndex = newWeapon;
                return { ...prev, kills: newKills, weaponIndex: newWeapon };
              });
            }
            break;
          }
        }
      }

      // Hit player
      if (!hit && p.owner === 'enemy') {
        const dist = p.mesh.position.distanceTo(player.position);
        if (dist < 1.5) {
          hit = true;
          setGameState(prev => {
            const newHealth = Math.max(0, prev.health - 10);
            if (newHealth <= 0) gameRef.current.isGameOver = true;
            return { ...prev, health: newHealth, isGameOver: newHealth <= 0 };
          });
          document.getElementById('damage-overlay')?.classList.add('flash');
          setTimeout(() => document.getElementById('damage-overlay')?.classList.remove('flash'), 200);
        }
      }

      if (hit || p.life <= 0 || p.mesh.position.y < 0) {
        scene.remove(p.mesh);
        projectiles.splice(i, 1);
      }
    }
  };

  const spawnEnemies = () => {
    if (gameRef.current.enemies.length >= 10) return;
    if (Math.random() > 0.02) return;

    const angle = Math.random() * Math.PI * 2;
    const dist = 50 + Math.random() * 50;
    const x = gameRef.current.player.position.x + Math.cos(angle) * dist;
    const z = gameRef.current.player.position.z + Math.sin(angle) * dist;

    const group = new THREE.Group();
    const bodyGeo = new THREE.BoxGeometry(1, 2, 1);
    const bodyMat = new THREE.MeshStandardMaterial({ color: COLORS.RED, emissive: COLORS.RED, emissiveIntensity: 0.5 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    group.add(body);

    const eyeGeo = new THREE.BoxGeometry(0.8, 0.2, 0.2);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(0, 0.6, 0.5);
    group.add(eye);

    group.position.set(x, 1, z);
    gameRef.current.scene.add(group);

    gameRef.current.enemies.push({
      mesh: group,
      health: 50,
      lastFire: 0,
      velocity: new THREE.Vector3(),
    });
  };

  const updateEnemies = (delta: number) => {
    const { enemies, player, scene, projectiles } = gameRef.current;

    for (const e of enemies) {
      const dist = e.mesh.position.distanceTo(player.position);
      
      if (dist > 10) {
        const dir = player.position.clone().sub(e.mesh.position).normalize();
        e.mesh.position.add(dir.multiplyScalar(5 * delta));
        e.mesh.lookAt(player.position.x, 1, player.position.z);
      }

      const now = performance.now();
      if (dist < 40 && now - e.lastFire > 2000) {
        e.lastFire = now;
        const dir = player.position.clone().sub(e.mesh.position).normalize();
        
        const pGeo = new THREE.BoxGeometry(0.2, 0.2, 0.6);
        const pMat = new THREE.MeshBasicMaterial({ color: COLORS.RED });
        const pMesh = new THREE.Mesh(pGeo, pMat);
        pMesh.position.copy(e.mesh.position);
        pMesh.lookAt(player.position);

        projectiles.push({
          mesh: pMesh,
          velocity: dir.multiplyScalar(30),
          owner: 'enemy',
          damage: 10,
          life: 5,
        });
        scene.add(pMesh);
      }
    }
  };

  const createExplosion = (pos: THREE.Vector3, color: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
      const mat = new THREE.MeshBasicMaterial({ color });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );

      gameRef.current.particles.push({
        mesh,
        velocity: vel,
        life: 0.5 + Math.random() * 0.5,
      });
      gameRef.current.scene.add(mesh);
    }
  };

  const updateParticles = (delta: number) => {
    const { particles, scene } = gameRef.current;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.mesh.position.add(p.velocity.clone().multiplyScalar(delta));
      p.life -= delta;
      p.mesh.scale.multiplyScalar(0.95);
      if (p.life <= 0) {
        scene.remove(p.mesh);
        particles.splice(i, 1);
      }
    }
  };

  const updateMuzzleFlash = (delta: number) => {
    if (gameRef.current.muzzleFlash.intensity > 0) {
      gameRef.current.muzzleFlash.intensity -= delta * 20;
    }
  };

  const handleStart = () => {
    gameRef.current.isStarted = true;
    setGameState(prev => ({ ...prev, isStarted: true }));
    if (!isMobile()) {
      gameRef.current.renderer.domElement.requestPointerLock();
    }
  };

  const isMobile = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (touch.clientX < window.innerWidth / 2) {
      gameRef.current.joystick.active = true;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    e.preventDefault();
    const { joystick } = gameRef.current;
    
    for (let i = 0; i < e.touches.length; i++) {
      const touch = e.touches[i];
      const isLeft = touch.clientX < window.innerWidth / 2;
      
      if (isLeft && joystick.active) {
        // Joystick logic with deadzone and sensitivity
        const centerX = window.innerWidth / 4;
        const centerY = window.innerHeight / 2;
        const dx = (touch.clientX - centerX) / 40;
        const dy = (touch.clientY - centerY) / 40;
        
        const mag = Math.sqrt(dx * dx + dy * dy);
        const limit = 1.5;
        if (mag > limit) {
          joystick.x = (dx / mag) * limit;
          joystick.y = (dy / mag) * limit;
        } else {
          joystick.x = dx;
          joystick.y = dy;
        }
      } else if (!isLeft) {
        // Aim logic with improved sensitivity for iPhone
        if ((window as any).lastTouchX) {
          const dx = touch.clientX - (window as any).lastTouchX;
          const dy = touch.clientY - (window as any).lastTouchY;
          
          // Smoother interpolation for aim
          gameRef.current.player.rotation.y -= dx * 0.004;
          gameRef.current.player.rotation.x -= dy * 0.004;
          gameRef.current.player.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, gameRef.current.player.rotation.x));
        }
        (window as any).lastTouchX = touch.clientX;
        (window as any).lastTouchY = touch.clientY;
      }
    }
  };

  const onTouchEnd = () => {
    gameRef.current.joystick.active = false;
    gameRef.current.joystick.x = 0;
    gameRef.current.joystick.y = 0;
  };

  return (
    <div className="relative w-full h-screen overflow-hidden bg-black font-sans text-white select-none">
      <div ref={containerRef} className="absolute inset-0" />

      <div id="damage-overlay" className="absolute inset-0 pointer-events-none transition-opacity duration-200 opacity-0 bg-red-600/20" 
           style={{ boxShadow: 'inset 0 0 100px rgba(255,0,0,0.5)' }} />

      {gameState.isStarted && !gameState.isGameOver && (
        <div className="absolute inset-0 pointer-events-none p-6 flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <div className="bg-black/40 backdrop-blur-md border border-cyan-500/30 p-4 rounded-xl">
              <div className="text-xs uppercase tracking-widest text-cyan-400 mb-1">Health</div>
              <div className="w-48 h-2 bg-gray-800 rounded-full overflow-hidden">
                <div className="h-full bg-cyan-500 transition-all duration-300" style={{ width: `${gameState.health}%` }} />
              </div>
            </div>
            <div className="bg-black/40 backdrop-blur-md border border-magenta-500/30 p-4 rounded-xl text-right">
              <div className="text-xs uppercase tracking-widest text-magenta-400 mb-1">Kills</div>
              <div className="text-2xl font-bold">{gameState.kills}</div>
            </div>
          </div>

          <div className="flex justify-center items-end">
            <div className="bg-black/40 backdrop-blur-md border border-white/20 p-4 rounded-2xl flex flex-col items-center">
              <div className="text-xs uppercase tracking-widest text-gray-400 mb-2">Weapon</div>
              <div className="text-xl font-bold text-white">{WEAPONS[gameState.weaponIndex].name}</div>
              <div className="flex gap-1 mt-2">
                {WEAPONS.map((w, i) => (
                  <div key={i} className={`w-2 h-2 rounded-full ${i <= gameState.weaponIndex ? 'bg-cyan-500' : 'bg-gray-700'}`} />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {!gameState.isStarted && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 backdrop-blur-xl z-50">
          <h1 className="text-6xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-magenta-500 mb-4 italic">
            NEON STRIKE
          </h1>
          <p className="text-cyan-400/60 tracking-widest uppercase text-sm mb-12">Cyberpunk First Person Shooter</p>
          <button 
            onClick={handleStart}
            className="px-12 py-4 bg-transparent border-2 border-cyan-500 text-cyan-400 rounded-full font-bold text-xl hover:bg-cyan-500 hover:text-black transition-all duration-300 active:scale-95"
          >
            INITIALIZE SYSTEM
          </button>
          <div className="mt-12 grid grid-cols-2 gap-8 text-xs text-gray-500 uppercase tracking-widest">
            <div className="text-center">
              <div className="text-white mb-2">Desktop</div>
              WASD to Move<br/>Space to Jump<br/>Mouse to Aim
            </div>
            <div className="text-center">
              <div className="text-white mb-2">Mobile</div>
              Left Side Joystick<br/>Right Side Aim<br/>On-Screen Buttons
            </div>
          </div>
        </div>
      )}

      {gameState.isGameOver && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-950/90 backdrop-blur-xl z-50">
          <h2 className="text-8xl font-black text-white mb-4 italic">SYSTEM FAILURE</h2>
          <div className="text-2xl text-red-400 mb-12">Kills: {gameState.kills}</div>
          <button 
            onClick={() => window.location.reload()}
            className="px-12 py-4 bg-white text-black rounded-full font-bold text-xl hover:bg-red-500 hover:text-white transition-all duration-300"
          >
            REBOOT
          </button>
        </div>
      )}

      {gameState.isStarted && !gameState.isGameOver && isMobile() && (
        <div className="absolute inset-0 pointer-events-none">
          <button 
            onTouchStart={(e) => { e.preventDefault(); fireWeapon(); }}
            className="absolute bottom-12 right-12 w-24 h-24 rounded-full bg-cyan-500/20 border-2 border-cyan-500 backdrop-blur-md pointer-events-auto active:scale-90 flex items-center justify-center"
          >
            <div className="w-12 h-12 rounded-full bg-cyan-500 shadow-[0_0_20px_rgba(0,242,255,0.8)]" />
          </button>
          
          <button 
            onTouchStart={(e) => { e.preventDefault(); gameRef.current.keys['Space'] = true; }}
            onTouchEnd={() => { gameRef.current.keys['Space'] = false; }}
            className="absolute bottom-40 right-12 w-16 h-16 rounded-full bg-white/10 border border-white/30 backdrop-blur-md pointer-events-auto active:scale-90 flex items-center justify-center"
          >
            <span className="text-xs font-bold">JUMP</span>
          </button>

          <div 
            className="absolute top-0 right-0 w-1/2 h-full pointer-events-auto"
            onTouchMove={(e) => {
              const touch = e.touches[0];
              if ((window as any).lastTouchX) {
                const dx = touch.clientX - (window as any).lastTouchX;
                const dy = touch.clientY - (window as any).lastTouchY;
                gameRef.current.player.rotation.y -= dx * 0.005;
                gameRef.current.player.rotation.x -= dy * 0.005;
                gameRef.current.player.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, gameRef.current.player.rotation.x));
              }
              (window as any).lastTouchX = touch.clientX;
              (window as any).lastTouchY = touch.clientY;
            }}
            onTouchEnd={() => {
              (window as any).lastTouchX = null;
              (window as any).lastTouchY = null;
            }}
          />

          <div 
            className="absolute top-0 left-0 w-1/2 h-full pointer-events-auto"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
          />
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes flash {
          0% { opacity: 0; }
          50% { opacity: 1; }
          100% { opacity: 0; }
        }
        .flash {
          animation: flash 0.2s ease-out forwards;
        }
        canvas {
          display: block;
        }
      `}} />
    </div>
  );
}
