import SVGArray from './SVGArray.js'
import parser from '../modules/core/parser.js'
import Box from './Box.js'
import { pathParser } from '../utils/pathParser.js'

function arrayToString(a) {
  let s = ''
  for (let i = 0, il = a.length; i < il; i++) {
    s += a[i][0]

    if (a[i][1] != null) {
      s += a[i][1]

      if (a[i][2] != null) {
        s += ' '
        s += a[i][2]

        if (a[i][3] != null) {
          s += ' '
          s += a[i][3]
          s += ' '
          s += a[i][4]

          if (a[i][5] != null) {
            s += ' '
            s += a[i][5]
            s += ' '
            s += a[i][6]

            if (a[i][7] != null) {
              s += ' '
              s += a[i][7]
            }
          }
        }
      }
    }
  }

  return s + ' '
}

const DEG_TO_RAD = Math.PI / 180
const TWO_PI = 2 * Math.PI

// Track the current point before every command of an absolutized path array.
// Segment coordinates are all absolute (pathParser is called with
// toAbsolute = true), so a forward walk is enough to find the start point of
// each arc segment.
function segmentStartPoints(segments) {
  const starts = []
  let x = 0
  let y = 0
  let moveX = 0
  let moveY = 0

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const command = segment[0]

    starts[i] = [x, y]

    if (command === 'M') {
      x = segment[1]
      y = segment[2]
      moveX = x
      moveY = y
    } else if (command === 'L' || command === 'T') {
      x = segment[1]
      y = segment[2]
    } else if (command === 'H') {
      x = segment[1]
    } else if (command === 'V') {
      y = segment[1]
    } else if (command === 'C') {
      x = segment[5]
      y = segment[6]
    } else if (command === 'S' || command === 'Q') {
      x = segment[3]
      y = segment[4]
    } else if (command === 'A') {
      x = segment[6]
      y = segment[7]
    } else if (command === 'Z') {
      x = moveX
      y = moveY
    }
  }

  return starts
}

// Endpoint-to-center conversion for an SVG arc (see SVG implnote
// "Arc Conversion from Endpoint to Center"). The returned ellipse is the
// geometry a renderer actually draws, including the out-of-range radii
// correction.
function arcToCenterForm(segment, start) {
  const [, rx0, ry0, phiDeg, largeFlag, sweepFlag, x1, y1] = segment
  const [x0, y0] = start

  let rx = Math.abs(rx0)
  let ry = Math.abs(ry0)
  const phi = Number(phiDeg) * DEG_TO_RAD
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)

  const dx = (x0 - x1) / 2
  const dy = (y0 - y1) / 2
  const xPrime = cosPhi * dx + sinPhi * dy
  const yPrime = -sinPhi * dx + cosPhi * dy

  // Make the radii large enough to connect the endpoints
  const radiusScale = Math.sqrt(
    (xPrime * xPrime) / (rx * rx) + (yPrime * yPrime) / (ry * ry)
  )
  if (radiusScale > 1) {
    rx *= radiusScale
    ry *= radiusScale
  }

  const rx2 = rx * rx
  const ry2 = ry * ry
  const numerator = rx2 * ry2 - rx2 * yPrime * yPrime - ry2 * xPrime * xPrime
  const denominator = rx2 * yPrime * yPrime + ry2 * xPrime * xPrime
  const factor = Math.sqrt(Math.max(0, numerator / denominator))

  // The two flag combinations select one of the two possible centers
  const sign = Number(largeFlag) === Number(sweepFlag) ? -1 : 1
  const centerXPrime = sign * ((rx * yPrime) / ry) * factor
  const centerYPrime = sign * ((-ry * xPrime) / rx) * factor

  const cx = cosPhi * centerXPrime - sinPhi * centerYPrime + (x0 + x1) / 2
  const cy = sinPhi * centerXPrime + cosPhi * centerYPrime + (y0 + y1) / 2

  // Endpoint directions in the ellipse's unrotated frame
  const endXPrime = cosPhi * -dx + sinPhi * -dy
  const endYPrime = -sinPhi * -dx + cosPhi * -dy
  const startUx = (xPrime - centerXPrime) / rx
  const startUy = (yPrime - centerYPrime) / ry
  const endUx = (endXPrime - centerXPrime) / rx
  const endUy = (endYPrime - centerYPrime) / ry

  const thetaStart = Math.atan2(startUy, startUx)
  let deltaTheta = Math.atan2(
    startUx * endUy - startUy * endUx,
    startUx * endUx + startUy * endUy
  )

  if (Number(sweepFlag) === 0 && deltaTheta > 0) deltaTheta -= TWO_PI
  if (Number(sweepFlag) === 1 && deltaTheta < 0) deltaTheta += TWO_PI

  // A point in the middle of the actually traversed interval, used to tell
  // the mapped arc apart from its complementary arc after the scale.
  const midTheta = thetaStart + deltaTheta / 2
  const midPoint = [
    cosPhi * rx * Math.cos(midTheta) - sinPhi * ry * Math.sin(midTheta) + cx,
    sinPhi * rx * Math.cos(midTheta) + cosPhi * ry * Math.sin(midTheta) + cy
  ]

  return { cx, cy, rx, ry, cosPhi, sinPhi, thetaStart, deltaTheta, midPoint }
}

// Resize one arc command by sx/sy. A non-uniform scale maps a rotated
// ellipse to a new ellipse whose radii and rotation differ, so multiplying
// the radii in place while keeping the old rotation does not produce the
// stretched arc. The returned tuple is the new A segment parameters
// [rx, ry, rotation, largeArcFlag, sweepFlag, x, y] in absolute coords.
function scaleArcSegment(segment, start, box, width, height) {
  const x0 = start[0]
  const y0 = start[1]
  const x1 = segment[6]
  const y1 = segment[7]

  // Same affine mapping the rest of size() applies to coordinates
  const mapX = (x) => ((x - box.x) * width) / box.width + box.x
  const mapY = (y) => ((y - box.y) * height) / box.height + box.y
  const q0 = [mapX(x0), mapY(y0)]
  const q1 = [mapX(x1), mapY(y1)]

  const sx = width / box.width
  const sy = height / box.height

  // A zero (or non-finite) scale collapses the ellipse on one axis; let the
  // renderer turn the zero-radius arc into a line to the moved endpoint.
  if (!(sx > 0) || !(sy > 0) || !isFinite(sx) || !isFinite(sy)) {
    return [
      segment[1] * sx,
      segment[2] * sy,
      segment[3],
      segment[4],
      segment[5],
      q1[0],
      q1[1]
    ]
  }

  const source = arcToCenterForm(segment, start)

  // Quadratic form A of the source ellipse:
  // (p - c)^T A (p - c) = 1 with A = R(phi) diag(1/rx^2, 1/ry^2) R(phi)^T
  const { cosPhi: cp, sinPhi: sp, rx, ry } = source
  const invRx2 = 1 / (rx * rx)
  const invRy2 = 1 / (ry * ry)
  const a11 = cp * cp * invRx2 + sp * sp * invRy2
  const a12 = cp * sp * (invRx2 - invRy2)
  const a22 = sp * sp * invRx2 + cp * cp * invRy2

  // Image under q' = S q with S = diag(sx, sy): A' = S^-1 A S^-1
  const ap11 = a11 / (sx * sx)
  const ap12 = a12 / (sx * sy)
  const ap22 = a22 / (sy * sy)

  // Eigendecomposition of the symmetric 2x2 matrix. The smaller eigenvalue
  // belongs to the major semi-axis.
  const trace = ap11 + ap22
  const discriminant = Math.sqrt(((ap11 - ap22) / 2) ** 2 + ap12 * ap12)
  const lambdaMajor = trace / 2 - discriminant
  const lambdaMinor = trace / 2 + discriminant
  const majorRadius = 1 / Math.sqrt(lambdaMajor)
  const minorRadius = 1 / Math.sqrt(lambdaMinor)

  // Direction of the major axis (eigenvector of lambdaMajor, i.e. the
  // diagonal entry with the smaller quadratic coefficient)
  let phiRad
  if (Math.abs(ap12) > 1e-14) {
    phiRad = Math.atan2(lambdaMajor - ap11, ap12)
  } else {
    phiRad = ap11 <= ap22 ? 0 : Math.PI / 2
  }
  let phiDeg = (phiRad * 180) / Math.PI
  // An axis direction is defined modulo 180 degrees
  phiDeg = ((phiDeg % 180) + 180) % 180

  const cosNew = Math.cos(phiDeg * DEG_TO_RAD)
  const sinNew = Math.sin(phiDeg * DEG_TO_RAD)
  const centerNew = [mapX(source.cx), mapY(source.cy)]

  const toFrame = (point) => {
    const dx = point[0] - centerNew[0]
    const dy = point[1] - centerNew[1]
    // R(-phi) applied to the offset, then normalized by the semi-axes
    return [
      (cosNew * dx + sinNew * dy) / majorRadius,
      (-sinNew * dx + cosNew * dy) / minorRadius
    ]
  }

  const u0 = toFrame(q0)
  const u1 = toFrame(q1)
  const theta0 = Math.atan2(u0[1], u0[0])
  const principalDelta = Math.atan2(
    u0[0] * u1[1] - u0[1] * u1[0],
    u0[0] * u1[0] + u0[1] * u1[1]
  )

  // The affine map preserves orientation for positive scales, so the sweep
  // direction stays the same. The two candidate signed intervals are the
  // principal arc and its complement; choose the one that contains the image
  // of the source arc midpoint, which lies on the actually traversed arc.
  const mappedMidpoint = [mapX(source.midPoint[0]), mapY(source.midPoint[1])]
  const thetaMid = Math.atan2(
    toFrame(mappedMidpoint)[1],
    toFrame(mappedMidpoint)[0]
  )

  const candidates = [
    principalDelta,
    principalDelta > 0 ? principalDelta - TWO_PI : principalDelta + TWO_PI
  ]

  const containsAngle = (angle, start, delta) => {
    // Position of `angle` relative to the interval start, wrapped into
    // [0, 2PI)
    const relative = (((angle - start) % TWO_PI) + TWO_PI) % TWO_PI
    if (delta >= 0) {
      return relative <= delta + 1e-9
    }
    return relative >= TWO_PI + delta - 1e-9
  }

  let delta = principalDelta
  for (const candidate of candidates) {
    if (containsAngle(thetaMid, theta0, candidate)) {
      delta = candidate
      break
    }
  }

  const sweep = delta > 0 ? 1 : 0
  const large = Math.abs(delta) > Math.PI ? 1 : 0

  return [majorRadius, minorRadius, phiDeg, large, sweep, q1[0], q1[1]]
}

export default class PathArray extends SVGArray {
  // Get bounding box of path
  bbox() {
    parser().path.setAttribute('d', this.toString())
    return new Box(parser.nodes.path.getBBox())
  }

  // Move path string
  move(x, y) {
    // get bounding box of current situation
    const box = this.bbox()

    // get relative offset
    x -= box.x
    y -= box.y

    if (!isNaN(x) && !isNaN(y)) {
      // move every point
      for (let l, i = this.length - 1; i >= 0; i--) {
        l = this[i][0]

        if (l === 'M' || l === 'L' || l === 'T') {
          this[i][1] += x
          this[i][2] += y
        } else if (l === 'H') {
          this[i][1] += x
        } else if (l === 'V') {
          this[i][1] += y
        } else if (l === 'C' || l === 'S' || l === 'Q') {
          this[i][1] += x
          this[i][2] += y
          this[i][3] += x
          this[i][4] += y

          if (l === 'C') {
            this[i][5] += x
            this[i][6] += y
          }
        } else if (l === 'A') {
          this[i][6] += x
          this[i][7] += y
        }
      }
    }

    return this
  }

  // Absolutize and parse path to array
  parse(d = 'M0 0') {
    if (Array.isArray(d)) {
      d = Array.prototype.concat.apply([], d).toString()
    }

    return pathParser(d)
  }

  // Resize path string
  size(width, height) {
    // get bounding box of current situation
    const box = this.bbox()
    let i, l

    // If the box width or height is 0 then we ignore
    // transformations on the respective axis
    box.width = box.width === 0 ? 1 : box.width
    box.height = box.height === 0 ? 1 : box.height

    // Start points are read from the original array because the loop below
    // mutates segments in place (and walks backwards).
    const starts = segmentStartPoints(this)

    // recalculate position of all points according to new size
    for (i = this.length - 1; i >= 0; i--) {
      l = this[i][0]

      if (l === 'M' || l === 'L' || l === 'T') {
        this[i][1] = ((this[i][1] - box.x) * width) / box.width + box.x
        this[i][2] = ((this[i][2] - box.y) * height) / box.height + box.y
      } else if (l === 'H') {
        this[i][1] = ((this[i][1] - box.x) * width) / box.width + box.x
      } else if (l === 'V') {
        this[i][1] = ((this[i][1] - box.y) * height) / box.height + box.y
      } else if (l === 'C' || l === 'S' || l === 'Q') {
        this[i][1] = ((this[i][1] - box.x) * width) / box.width + box.x
        this[i][2] = ((this[i][2] - box.y) * height) / box.height + box.y
        this[i][3] = ((this[i][3] - box.x) * width) / box.width + box.x
        this[i][4] = ((this[i][4] - box.y) * height) / box.height + box.y

        if (l === 'C') {
          this[i][5] = ((this[i][5] - box.x) * width) / box.width + box.x
          this[i][6] = ((this[i][6] - box.y) * height) / box.height + box.y
        }
      } else if (l === 'A') {
        // Resize the arc as a whole: radii, rotation and flags are
        // recomputed for the ellipse obtained by the non-uniform scale,
        // and the endpoint is moved with the rest of the path.
        const scaledArc = scaleArcSegment(
          this[i],
          starts[i],
          box,
          width,
          height
        )
        this[i][1] = scaledArc[0]
        this[i][2] = scaledArc[1]
        this[i][3] = scaledArc[2]
        this[i][4] = scaledArc[3]
        this[i][5] = scaledArc[4]
        this[i][6] = scaledArc[5]
        this[i][7] = scaledArc[6]
      }
    }

    return this
  }

  // Convert array to string
  toString() {
    return arrayToString(this)
  }
}
