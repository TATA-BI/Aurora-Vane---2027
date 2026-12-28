import * as THREE from 'three';

/**
 * Custom GLSL material for the gas giant surface:
 * - Samples procedural banded atmospheric cloud texture
 * - Smooth warm upper-right solar terminator lighting with subtle limb darkening
 * - Analytical live ring shadows projected cleanly onto the sphere at any tilt angle
 * - Soft warm rim atmospheric scattering near the sunlit horizon
 */
export function createPlanetShaderMaterial(
  planetMap: THREE.Texture,
  ringMap: THREE.Texture,
  sunDir: THREE.Vector3,
  ringInner: number,
  ringOuter: number,
  oblateness: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: planetMap },
      uRingMap: { value: ringMap },
      uSunDir: { value: sunDir.clone().normalize() },
      uRingInvMatrix: { value: new THREE.Matrix4() },
      uRingInner: { value: ringInner },
      uRingOuter: { value: ringOuter },
      uOblateness: { value: oblateness },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform sampler2D uRingMap;
      uniform vec3 uSunDir;
      uniform mat4 uRingInvMatrix;
      uniform float uRingInner;
      uniform float uRingOuter;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float computeRingShadow(vec3 worldPos, vec3 sunDir) {
        vec3 lp = (uRingInvMatrix * vec4(worldPos, 1.0)).xyz;
        vec3 ld = normalize((uRingInvMatrix * vec4(sunDir, 0.0)).xyz);

        // Avoid dividing near parallel grazing rays
        if (abs(ld.y) < 0.015) return 1.0;

        float t = -lp.y / ld.y;
        if (t <= 0.0) return 1.0;

        vec3 hit = lp + ld * t;
        float hr = length(hit.xz);
        float u = (hr - uRingInner) / (uRingOuter - uRingInner);
        if (u < 0.0 || u > 1.0) return 1.0;

        float ringAlpha = texture2D(uRingMap, vec2(u, 0.5)).a;
        return 1.0 - ringAlpha * 0.62;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 albedo = texture2D(uMap, vUv).rgb;

        // Soft diffused terminator wrap typical of thick gas giant atmospheres
        float ndl = dot(N, L);
        float diffuse = smoothstep(-0.14, 0.92, ndl);

        // Analytical ring shadow cast onto the planet bands
        float ringShadow = computeRingShadow(vWorldPos, L);

        // Warm subtle sunlit key tint + rich velvety deep night fill
        vec3 sunTint = vec3(1.12, 1.01, 0.89);
        vec3 nightFill = vec3(0.012, 0.011, 0.010);
        vec3 ambientBounce = vec3(0.022, 0.019, 0.016) * (0.35 + 0.65 * max(0.0, dot(N, vec3(-0.3, -0.5, 0.6))));

        // Gentle atmospheric scattering rim toward sunlit edge
        float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        float sunFacing = smoothstep(-0.22, 0.65, ndl);
        vec3 rimColor = vec3(0.95, 0.84, 0.70) * fresnel * sunFacing * 0.44;

        // Very faint cool-taupe back-rim so dark left limb separates crisply from deep space
        float darkRim = pow(1.0 - max(0.0, dot(N, V)), 4.6) * (1.0 - sunFacing) * 0.08;
        vec3 darkRimColor = vec3(0.55, 0.49, 0.45) * darkRim;

        vec3 lit = albedo * (nightFill + ambientBounce + sunTint * diffuse * ringShadow * 1.18);
        vec3 finalColor = lit + rimColor + darkRimColor;

        gl_FragColor = vec4(finalColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Outer Fresnel atmospheric glow halo surrounding the gas giant limb.
 */
export function createAtmosphereGlowMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Soft BackSide limb glow halo
        float viewDot = clamp(dot(N, -V), 0.0, 1.0);
        float glow = pow(1.0 - viewDot, 3.6);
        float sunWrap = smoothstep(-0.35, 0.72, dot(N, L));

        vec3 warmHalo = vec3(0.95, 0.85, 0.72);
        vec3 coolHalo = vec3(0.52, 0.48, 0.44);
        vec3 col = mix(coolHalo * 0.28, warmHalo, sunWrap);

        float alpha = glow * mix(0.14, 0.44, sunWrap);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Custom GLSL shader for the massive sweeping planetary ring system:
 * - High-resolution concentric radial texture lookup
 * - Live azimuthal micro-swirls so spinning the rings produces mesmerizing optical movement
 * - Crisp analytical planet umbra/penumbra cylinder shadow cast across the back-left arc
 * - Warm forward/side solar phase scattering so the front/right arc gleams softly
 */
export function createRingShaderMaterial(
  ringMap: THREE.Texture,
  sunDir: THREE.Vector3,
  planetRadius: number,
  oblateness: number,
  ringInner: number,
  ringOuter: number,
  opacityScale = 1.0,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringMap },
      uSunDir: { value: sunDir.clone().normalize() },
      uPlanetRadius: { value: planetRadius },
      uOblateness: { value: oblateness },
      uRingInner: { value: ringInner },
      uRingOuter: { value: ringOuter },
      uTime: { value: 0 },
      uOpacityScale: { value: opacityScale },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRingMap;
      uniform vec3 uSunDir;
      uniform float uPlanetRadius;
      uniform float uOblateness;
      uniform float uRingInner;
      uniform float uRingOuter;
      uniform float uTime;
      uniform float uOpacityScale;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;

      // Lightweight hash for crisp azimuthal icy grain sparkles
      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        float radius = length(vLocalPos.xz);
        float u = clamp((radius - uRingInner) / (uRingOuter - uRingInner), 0.0, 1.0);
        float angle = atan(vLocalPos.z, vLocalPos.x);

        vec4 texSample = texture2D(uRingMap, vec2(u, 0.5));
        if (texSample.a < 0.008) discard;

        // Subtle live swirling streaks along ring circumference
        float arcNoise =
          sin(angle * 7.0 + u * 48.0) * 0.045 +
          sin(angle * 19.0 - u * 110.0) * 0.032 +
          sin(angle * 41.0 + u * 210.0) * 0.02;

        // Fine sparkling icy crystal glint along the ring bands
        float grain = hash21(vec2(floor(u * 420.0), floor(angle * 320.0)));
        float sparkle = pow(grain, 22.0) * 0.9;

        // Analytical planet shadow cylinder cast onto the back side of the rings
        vec3 L = normalize(uSunDir);
        float alongSun = dot(vWorldPos, L);
        float shadowFactor = 1.0;
        if (alongSun < 0.0) {
          vec3 perp = vWorldPos - L * alongSun;
          // Match subtle polar oblateness of the planet
          perp.y /= max(0.8, uOblateness);
          float dist = length(perp);
          shadowFactor = mix(0.055, 1.0, smoothstep(uPlanetRadius * 0.955, uPlanetRadius * 1.045, dist));
        }

        // Solar phase glow (brighter when glancing toward the upper-right sun)
        vec3 V = normalize(cameraPosition - vWorldPos);
        float phase = pow(max(0.0, dot(-V, L)), 2.5) * 0.35 + 0.85;
        float topRimBoost = smoothstep(-0.2, 0.9, dot(normalize(vWorldPos), L)) * 0.22;

        // Subtle edge translucency so the planet limb glows softly behind the inner C-ring
        vec3 baseCol = texSample.rgb * (1.0 + arcNoise);
        vec3 sunWarm = vec3(1.08, 0.98, 0.86);
        vec3 darkShade = vec3(0.012, 0.011, 0.010);

        vec3 litColor = baseCol * mix(darkShade, sunWarm * (phase + topRimBoost), shadowFactor);
        // Add shimmering ice particle highlights on the sunlit portion
        litColor += vec3(1.0, 0.94, 0.84) * sparkle * shadowFactor * texSample.a;

        // Slight edge fade near very inner and outer margins
        float finalAlpha = texSample.a * uOpacityScale;
        finalAlpha = clamp(finalAlpha, 0.0, 0.98);

        gl_FragColor = vec4(litColor, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });
}

/**
 * Custom GLSL shader for 18,000+ orbiting icy ring dust motes with Keplerian differential motion,
 * twinkle glints, and automatic darkening inside the planet's analytical shadow.
 */
export function createRingParticlesMaterial(
  spriteTex: THREE.Texture,
  sunDir: THREE.Vector3,
  planetRadius: number,
  oblateness: number,
  pixelRatio: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSprite: { value: spriteTex },
      uSunDir: { value: sunDir.clone().normalize() },
      uPlanetRadius: { value: planetRadius },
      uOblateness: { value: oblateness },
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aRadius;
      attribute float aHeight;
      attribute vec3 aColor;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform vec3 uSunDir;
      uniform float uPlanetRadius;
      uniform float uOblateness;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        // True differential Keplerian orbital angle around local Y axis inside the 45°-tilted plane
        float angle = aPhase + uTime * aSpeed;
        vec3 localPos = vec3(
          cos(angle) * aRadius,
          aHeight,
          sin(angle) * aRadius
        );

        vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        // Planet shadow attenuation
        vec3 L = normalize(uSunDir);
        float alongSun = dot(worldPos.xyz, L);
        float shadow = 1.0;
        if (alongSun < 0.0) {
          vec3 perp = worldPos.xyz - L * alongSun;
          perp.y /= max(0.8, uOblateness);
          shadow = mix(0.08, 1.0, smoothstep(uPlanetRadius * 0.96, uPlanetRadius * 1.05, length(perp)));
        }

        // Subtle crystalline twinkle as ice grains tumble in sunlight
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + aPhase * 17.0);
        float dist = max(6.0, -mvPosition.z);

        // Sparkle boost for foreground lower-right ice grains catching the sun
        vec3 V = normalize(cameraPosition - worldPos.xyz);
        float forwardGlow = 1.0 + pow(max(0.0, dot(-V, L)), 3.0) * 0.85;

        gl_PointSize = clamp((aSize * uPixelRatio * 145.0) / dist, 1.2, 16.0);
        vColor = aColor * shadow * forwardGlow * (0.9 + 0.25 * twinkle);
        vAlpha = mix(0.18, 0.92, twinkle) * mix(0.14, 1.0, shadow);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSprite;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        float a = tex.a * vAlpha;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vColor * tex.rgb, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Large BackSide deep space nebula dome matching the warm smoky gray-taupe cosmic dust clouds
 * over near-black velvet space seen in the reference artwork.
 */
export function createSpaceBackdropMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 deepSpace = vec3(0.0012, 0.0011, 0.0013);

        // Diagonal dusty nebula cloud belt similar to the soft gray wisps in the reference
        float belt = exp(-pow(d.y * 1.9 + d.x * 0.72, 2.0) * 2.2);
        float n1 = fbm(d * 3.8 + vec3(1.2, -0.8, 0.5));
        float n2 = fbm(d * 8.4 + vec3(-2.1, 1.3, -1.7));
        float dust = smoothstep(0.40, 0.90, n1 * 0.7 + n2 * 0.35) * belt;

        vec3 dustCol = mix(vec3(0.012, 0.011, 0.010), vec3(0.042, 0.036, 0.031), n2);
        vec3 col = deepSpace + dustCol * dust * 0.95;

        // Warm broad atmospheric solar wash emanating from the upper-right sky
        float sunGlow = max(0.0, dot(d, normalize(uSunDir)));
        col += vec3(0.14, 0.11, 0.075) * pow(sunGlow, 7.0) * 0.6;
        col += vec3(0.55, 0.44, 0.32) * pow(sunGlow, 42.0) * 0.48;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
}

/**
 * Soft additive god-ray shaft radiating from the upper-right sun across the planet limb.
 */
export function createSunRayMaterial(opacity = 0.07): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        // Horizontal soft gaussian fade from ray center
        float across = sin(vUv.x * 3.14159265);
        across = pow(max(0.0, across), 2.8);

        // Longitudinal fade from top (sun source) toward planet
        float along = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.05, vUv.y);
        vec3 rayColor = vec3(0.95, 0.85, 0.70);

        gl_FragColor = vec4(rayColor, across * along * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}
