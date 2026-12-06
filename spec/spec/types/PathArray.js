/* globals describe, expect, it, beforeEach */

import { PathArray, Box } from '../../../src/main.js'

describe('PathArray.js', () => {
  let p1, p2, p3

  beforeEach(() => {
    p1 = new PathArray('m10 10 h 80 v 80 h -80 l 300 400 z')
    p2 = new PathArray(
      'm10 80 c 40 10 65 10 95 80 s 150 150 180 80 t 300 300 q 52 10 95 80 z'
    )
    p3 = new PathArray('m80 80 A 45 45, 0, 0, 0, 125 125 L 125 80 z')
  })

  it('parses flat arrays correctly', () => {
    const arr = new PathArray(['M', 0, 0, 'L', 100, 100, 'z'])
    expect(arr.toString()).toBe('M0 0L100 100Z ')
  })

  it('parses nested arrays correctly', () => {
    const arr = new PathArray([['M', 0, 0], ['L', 100, 100], ['z']])
    expect(arr.toString()).toBe('M0 0L100 100Z ')
  })

  // this test is designed to cover a certain line but it doesn't work because of #608
  it('returns the valueOf when PathArray is given', () => {
    const p = new PathArray('m10 10 h 80 v 80 h -80 l 300 400 z')

    expect(new PathArray(p)).toEqual(p)
  })

  describe('move()', () => {
    it('moves all points in a straight path', () => {
      expect(p1.move(100, 200).toString()).toBe(
        'M100 200H180V280H100L400 680Z '
      )
    })

    it('moves all points in a curved path', () => {
      expect(p2.move(100, 200).toString()).toBe(
        'M100 200C140 210 165 210 195 280S345 430 375 360T675 660Q727 670 770 740Z '
      )
    })

    it('moves all points in a arc path', () => {
      expect(p3.move(100, 200).toString()).toBe(
        'M100 200A45 45 0 0 0 145 245L145 200Z '
      )
    })

    it('does nothing if passed number is not a number', () => {
      expect(p3.move()).toEqual(p3)
    })
  })

  describe('size()', () => {
    it('resizes all points in a straight path', () => {
      expect(p1.size(600, 200).toString()).toBe(
        'M10 10H170V43.333333333333336H10L610 210Z '
      )
    })

    it('resizes all points in a curved path', () => {
      expect(p2.size(600, 200).toString()).toBe(
        'M10 80C45.82089552238806 83.70370370370371 68.2089552238806 83.70370370370371 95.07462686567165 109.62962962962963S229.40298507462686 165.1851851851852 256.2686567164179 139.25925925925927T524.9253731343283 250.37037037037038Q571.4925373134329 254.07407407407408 610 280Z '
      )
    })

    it('resizes all points in a arc path', () => {
      const expected = [
        ['M', 80, 80],
        ['A', 600, 200, 0, 0, 0, 680, 280],
        ['L', 680, 80],
        ['Z']
      ]

      const toBeTested = p3.size(600, 200)

      for (let i = toBeTested.length; i--;) {
        expect(toBeTested[i].shift().toUpperCase()).toBe(
          expected[i].shift().toUpperCase()
        )
        for (let j = toBeTested[i].length; j--;) {
          expect(toBeTested[i][j]).toBeCloseTo(expected[i][j])
        }
      }
    })
  })

  describe('arc width doubling', () => {
    // The activity-page banner: a 40deg rotated return arc whose rotation is
    // sometimes written with a leading zero (`040`). The box values are the
    // measured ones; width is doubled while height is kept.
    const bannerBox = () =>
      new Box(
        -9.205453872680664,
        -29.36750030517578,
        69.20545196533203,
        39.36750030517578
      )

    const doubleWidth = (d, box, width, height) => {
      const array = new PathArray(d)
      // The geometry under test is the resize math itself; the box is the
      // measured page box supplied by the scenario.
      array.bbox = () => box
      array.size(width, height)
      return array
    }

    it('parses the zero-padded rotation identically to the plain angle', () => {
      const plain = new PathArray('M0 0 A40 15 40 0 1 60 10')
      const padded = new PathArray('M0 0 A40 15 040 0 1 60 10')
      expect(padded[1]).toEqual(plain[1])
      expect(padded[1][3]).toBe(40)
      expect(padded[1][4]).toBe(0)
      expect(padded[1][5]).toBe(1)
      expect(padded[1][6]).toBe(60)
      expect(padded[1][7]).toBe(10)
    })

    it('stretches the rotated arc horizontally and keeps both spellings equal', () => {
      const width = 138.41090393066406
      const height = 39.36750030517578
      const plain = doubleWidth(
        'M0 0 A40 15 40 0 1 60 10',
        bannerBox(),
        width,
        height
      )
      const padded = doubleWidth(
        'M0 0 A40 15 040 0 1 60 10',
        bannerBox(),
        width,
        height
      )

      expect(padded.toString()).toBe(plain.toString())
      expect(padded[0]).toEqual(['M', 9.205453872680664, 0])

      const arc = padded[1]
      expect(arc[0]).toBe('A')
      // The non-uniform scale remaps the rotated ellipse: radii and
      // rotation are recomputed instead of scaling radii in place.
      expect(arc[1]).toBeCloseTo(82.86890459396176, 8)
      expect(arc[2]).toBeCloseTo(21.579693520833633, 8)
      expect(arc[3]).toBeCloseTo(19.541798232840648, 8)
      expect(arc[4]).toBe(0)
      expect(arc[5]).toBe(1)
      expect(arc[6]).toBeCloseTo(129.20545387268066, 8)
      expect(arc[7]).toBeCloseTo(10, 8)
    })

    it('leaves the axis-aligned semicircle as A100 50 0 0 1 200 0', () => {
      const arc = doubleWidth(
        'M0 0 A50 50 0 0 1 100 0',
        new Box(0, -50, 100, 50),
        200,
        50
      )
      expect(arc[0]).toEqual(['M', 0, 0])
      expect(arc[1]).toEqual(['A', 100, 50, 0, 0, 1, 200, 0])
    })

    it('moves the polygon right edge to x=210 without stretching height', () => {
      const poly = doubleWidth(
        'M10 10 L110 10 L110 40 Z',
        new Box(10, 10, 100, 30),
        200,
        30
      )
      expect(poly[0]).toEqual(['M', 10, 10])
      expect(poly[1]).toEqual(['L', 210, 10])
      expect(poly[2]).toEqual(['L', 210, 40])
      expect(poly[3]).toEqual(['Z'])
    })
  })

  describe('bbox()', () => {
    it('calculates the bounding box of the PathArray', () => {
      const box = new PathArray('M0 0 L 10 10').bbox()
      expect(box).toEqual(new Box(0, 0, 10, 10))
    })
  })
})
