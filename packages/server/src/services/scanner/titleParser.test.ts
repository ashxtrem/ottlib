import { sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReleaseName, parseTitle } from './titleParser.js';

describe('parseTitle', () => {
  it.each([
    ['Blade Runner 2049 (2017).mkv', 'Blade Runner 2049', 2017],
    ['2001 A Space Odyssey (1968).mkv', '2001 A Space Odyssey', 1968],
    ['1917 (2019).mkv', '1917', 2019],
    ['Action Jackson (1988).mkv', 'Action Jackson', 1988],
    ['The Family Man (2000).mkv', 'The Family Man', 2000],
    ['Sci-Fi Thing (2010).mkv', 'Sci Fi Thing', 2010],
    ['Blade.Runner.2049.2017.2160p.UHD.BluRay.x265-GROUP.mkv', 'Blade Runner 2049', 2017],
    ['Blade.Runner.2049.1080p.mkv', 'Blade Runner 2049', null],
    ['2001.A.Space.Odyssey.1968.1080p.BluRay.mkv', '2001 A Space Odyssey', 1968],
    ['2001.A.Space.Odyssey.mkv', '2001 A Space Odyssey', null],
    ['1917.2019.1080p.WEB-DL.mkv', '1917', 2019],
    ['1917.1080p.BluRay.mkv', '1917', null],
    ['2012 [2009] [1080p].mp4', '2012', 2009],
    ['2012.mkv', '2012', null],
    ['1984.1984.720p.mp4', '1984', 1984],
    ['2001.mkv', '2001', null],
    ['Class.of.1984.1982.BluRay.x264.mkv', 'Class of 1984', 1982],
    ['Wonder.Woman.1984.2020.WEB-DL.x265.mkv', 'Wonder Woman 1984', 2020],
    ['Escape.from.New.York.[1981].1080p.x264.mkv', 'Escape from New York', 1981],
    ['Apollo.13.1995.720p.mkv', 'Apollo 13', 1995],
    ['The.Darjeeling.Limited.2007.1080p.BluRay.mkv', 'The Darjeeling Limited', 2007],
    ['The.Darjeeling.Limited.1080p.BluRay.mkv', 'The Darjeeling Limited', null],
    ['The.Matrix.[1080p].(1999).mkv', 'The Matrix', 1999],
    ['Arrival.1080p.BluRay.2016.mkv', 'Arrival', 2016],
    ['District.9.2009.H.264.mkv', 'District 9', 2009],
    ['Dune.2021.HDR.2160p.mkv', 'Dune', 2021],
    ['The.1887.Experiment.1080p.mkv', 'The 1887 Experiment', null],
    ['A.Quiet.Place.Part.II.2020.WEBRip.mkv', 'A Quiet Place Part II', 2020],
    ['10.Cloverfield.Lane.2016.1080p.x264.mkv', '10 Cloverfield Lane', 2016],
    ['Roundhay Garden Scene (1888).mp4', 'Roundhay Garden Scene', 1888],
    ['Last.Action.Hero.1993.720p.mkv', 'Last Action Hero', 1993],
    ['Family.Plot.1976.BluRay.mkv', 'Family Plot', 1976],
    ['American.Crime.Story.S01E01.1080p.mkv', 'American Crime Story', null],
    ['The.Rocky.Horror.Picture.Show.1975.1080p.mkv', 'The Rocky Horror Picture Show', 1975],
    ['A.Romance.of.the.Redwoods.1917.mp4', 'A Romance of the Redwoods', 1917],
    ['Mystery.Train.1989.WEBRip.mp4', 'Mystery Train', 1989],
    ['The.King.of.Comedy.1982.1080p.mkv', 'The King of Comedy', 1982],
    ['Final.Fantasy.VII.Advent.Children.2005.720p.mkv', 'Final Fantasy VII Advent Children', 2005],
    ['Adventure.Time.S01E03.720p.mkv', 'Adventure Time', null],
    ['The.2020.Experience.1080p.mkv', 'The 2020 Experience', null],
    ['The.Year.2000.Was.Yesterday.2021.mkv', 'The Year 2000 Was Yesterday', 2021],
    ['Dune (1984) Remastered 2021 1080p.mkv', 'Dune', 1984],
    ['Dune [2021] 2160p WEB-DL.mkv', 'Dune', 2021],
    ['Dune.2021.1080p.x264-GROUP.mkv', 'Dune', 2021]
  ])('separates title and release year in %s', (file, title, year) => {
    expect(parseTitle(file)).toEqual({ title, year });
  });

  it.each([
    ['D:\\Movies\\The.Matrix.1999.1080p.BluRay.x264.mkv', { title: 'The Matrix', year: 1999 }],
    ['D:\\Movies\\3.Idiots.2009.720p.WEB-DL.mkv', { title: '3 Idiots', year: 2009 }],
    ['D:\\Movies\\Inception.1080p.x265.mkv', { title: 'Inception', year: null }],
    ['D:\\Movies\\Interstellar (2014) [WEBRip].mp4', { title: 'Interstellar', year: 2014 }],
    ['D:\\Movies\\Dune.Part.Two\\movie.mkv', { title: 'Dune Part Two', year: null }],
    ['D:\\Shows\\Dragon Ball SUPER - S01 E01 - A Peacetime Reward (720p BluRay - DUAL Audio).mkv', { title: 'Dragon Ball SUPER A Peacetime Reward', year: null }],
    ['D:\\Shows\\Some.Show.S02E08.Change.1080p.WEB-DL.mkv', { title: 'Some Show Change', year: null }],
    ['D:\\Shows\\Another Show 1x05 Title.mkv', { title: 'Another Show Title', year: null }],
    ['D:\\Shows\\01 Police Squad A Substantial Gift - Comedy 1982 Eng Subs 1080p [H264-mp4].mp4', { title: 'Police Squad A Substantial Gift', year: 1982 }],
    ['D:\\Shows\\03 Police Squad The Butler Did It - Comedy 1982 Eng Subs 1080p [H264-mp4].mp4', { title: 'Police Squad The Butler Did It', year: 1982 }],
    ['D:\\Movies\\300.2006.1080p.BluRay.x264.mkv', { title: '300', year: 2006 }]
  ])('parses %s', (path, expected) => expect(parseTitle(path.replaceAll('\\', sep))).toEqual(expected));
});

describe('parseReleaseName', () => {
  it.each([
    ['Inception.2010.2160p.BluRay.x265-GROUP', { title: 'Inception', year: 2010 }],
    ['The.Matrix.1999.1080p.BluRay.x264', { title: 'The Matrix', year: 1999 }],
    ['Dune Part Two 2024 WEB-DL', { title: 'Dune Part Two', year: 2024 }]
  ])('parses a bare release name without treating a codec as an extension: %s', (name, expected) => expect(parseReleaseName(name)).toEqual(expected));
});
