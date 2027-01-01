//! The named numbers of the three object models.

use std::collections::HashMap;
use std::sync::OnceLock;

const XL: &str = "
xlUp -4162 xlDown -4121 xlToLeft -4159 xlToRight -4161
xlNone -4142 xlAutomatic -4105 xlSolid 1 xlGray50 -4125 xlGray75 -4126 xlGray25 -4124 xlGray16 17 xlGray8 18 xlHorizontal -4128 xlVertical -4166
xlPatternNone -4142 xlPatternSolid 1 xlPatternAutomatic -4105 xlPatternGray50 -4125 xlPatternLinearGradient 4000
xlColorIndexNone -4142 xlColorIndexAutomatic -4105 xlUnderlineStyleNone -4142 xlUnderlineStyleSingle 2 xlUnderlineStyleDouble -4119 xlUnderlineStyleSingleAccounting 4 xlUnderlineStyleDoubleAccounting 5
xlCenter -4108 xlLeft -4131 xlRight -4152 xlTop -4160 xlBottom -4107 xlJustify -4130 xlDistributed -4117 xlGeneral 1 xlFill 5 xlCenterAcrossSelection 7
xlHAlignCenter -4108 xlHAlignLeft -4131 xlHAlignRight -4152 xlHAlignGeneral 1 xlHAlignJustify -4130 xlHAlignFill 5 xlHAlignCenterAcrossSelection 7 xlHAlignDistributed -4117
xlVAlignTop -4160 xlVAlignCenter -4108 xlVAlignBottom -4107 xlVAlignJustify -4130 xlVAlignDistributed -4117
xlUpward -4171 xlDownward -4170 xlContext -5002 xlLTR -5003 xlRTL -5004
xlContinuous 1 xlDash -4115 xlDashDot 4 xlDashDotDot 5 xlDot -4118 xlDouble -4119 xlSlantDashDot 13 xlLineStyleNone -4142
xlHairline 1 xlThin 2 xlMedium -4138 xlThick 4
xlEdgeLeft 7 xlEdgeTop 8 xlEdgeBottom 9 xlEdgeRight 10 xlInsideVertical 11 xlInsideHorizontal 12 xlDiagonalDown 5 xlDiagonalUp 6
xlAscending 1 xlDescending 2 xlYes 1 xlNo 2 xlGuess 0 xlSortOnValues 0 xlSortOnCellColor 1 xlSortOnFontColor 2 xlSortOnIcon 3 xlSortNormal 0 xlSortTextAsNumbers 1 xlTopToBottom 1 xlLeftToRight 2 xlSortColumns 1 xlSortRows 2 xlPinYin 1 xlStroke 2
xlSortLabels 2 xlSortValues 1
xlAnd 1 xlOr 2 xlTop10Items 3 xlBottom10Items 4 xlTop10Percent 5 xlBottom10Percent 6 xlFilterValues 7 xlFilterCellColor 8 xlFilterFontColor 9 xlFilterIcon 10 xlFilterDynamic 11 xlFilterCopy 2 xlFilterInPlace 1
xlFilterToday 1 xlFilterYesterday 2 xlFilterTomorrow 3 xlFilterThisWeek 4 xlFilterLastWeek 5 xlFilterNextWeek 6 xlFilterThisMonth 7 xlFilterLastMonth 8 xlFilterNextMonth 9 xlFilterThisQuarter 10 xlFilterLastQuarter 11 xlFilterNextQuarter 12 xlFilterThisYear 13 xlFilterLastYear 14 xlFilterNextYear 15 xlFilterYearToDate 16 xlFilterAboveAverage 33 xlFilterBelowAverage 34
xlValues -4163 xlFormulas -4123 xlComments -4144 xlNotes -4144 xlCommentsThreaded -4184 xlWhole 1 xlPart 2 xlByRows 1 xlByColumns 2 xlNext 1 xlPrevious 2 xlFormulas2 -4185
xlPasteAll -4104 xlPasteValues -4163 xlPasteFormats -4122 xlPasteFormulas -4123 xlPasteComments -4144 xlPasteValidation 6 xlPasteAllExceptBorders 7 xlPasteColumnWidths 8 xlPasteFormulasAndNumberFormats 11 xlPasteValuesAndNumberFormats 12 xlPasteAllUsingSourceTheme 13 xlPasteAllMergingConditionalFormats 14
xlPasteSpecialOperationNone -4142 xlPasteSpecialOperationAdd 2 xlPasteSpecialOperationSubtract 3 xlPasteSpecialOperationMultiply 4 xlPasteSpecialOperationDivide 5
xlAdd 2 xlSubtract 3 xlMultiply 4 xlDivide 5
xlShiftDown -4121 xlShiftUp -4162 xlShiftToLeft -4159 xlShiftToRight -4161 xlFormatFromLeftOrAbove 0 xlFormatFromRightOrBelow 1
xlCellTypeConstants 2 xlCellTypeFormulas -4123 xlCellTypeBlanks 4 xlCellTypeLastCell 11 xlCellTypeVisible 12 xlCellTypeComments -4144 xlCellTypeAllFormatConditions -4172 xlCellTypeSameFormatConditions -4173 xlCellTypeAllValidation -4174 xlCellTypeSameValidation -4175
xlNumbers 1 xlTextValues 2 xlLogical 4 xlErrors 16
xlErrDiv0 2007 xlErrNA 2042 xlErrName 2029 xlErrNull 2000 xlErrNum 2036 xlErrRef 2023 xlErrValue 2015
xlFillDefault 0 xlFillCopy 1 xlFillSeries 2 xlFillFormats 3 xlFillValues 4 xlFillDays 5 xlFillWeekdays 6 xlFillMonths 7 xlFillYears 8 xlLinearTrend 9 xlGrowthTrend 10 xlFlashFill 11
xlLinear -4132 xlGrowth 2 xlChronological 3 xlAutoFill 4 xlColumns 2 xlRows 1 xlDay 1 xlWeekday 2 xlMonth 3 xlYear 4
xlA1 1 xlR1C1 -4150 xlAbsolute 1 xlAbsRowRelColumn 2 xlRelRowAbsColumn 3 xlRelative 4
xlCalculationAutomatic -4105 xlCalculationManual -4135 xlCalculationSemiautomatic 2 xlDone 0 xlCalculating 1 xlPending 2
xlSheetVisible -1 xlSheetHidden 0 xlSheetVeryHidden 2 xlWorksheet -4167 xlChart -4109 xlWBATWorksheet -4167
xlDelimited 1 xlFixedWidth 2 xlTextQualifierDoubleQuote 1 xlTextQualifierSingleQuote 2 xlTextQualifierNone -4142 xlDoubleQuote 1 xlSingleQuote 2 xlGeneralFormat 1 xlTextFormat 2 xlMDYFormat 3 xlDMYFormat 4 xlYMDFormat 5 xlSkipColumn 9
xlCellValue 1 xlExpression 2 xlColorScale 3 xlDatabar 4 xlTop10 5 xlIconSets 6 xlUniqueValues 8 xlTextString 9 xlBlanksCondition 10 xlTimePeriod 11 xlAboveAverageCondition 12 xlNoBlanksCondition 13 xlErrorsCondition 16 xlNoErrorsCondition 17
xlBetween 1 xlNotBetween 2 xlEqual 3 xlNotEqual 4 xlGreater 5 xlLess 6 xlGreaterEqual 7 xlLessEqual 8
xlContains 0 xlDoesNotContain 1 xlBeginsWith 2 xlEndsWith 3 xlUnique 0 xlDuplicate 1 xlTop10Top 1 xlTop10Bottom 0 xlAboveAverage 0 xlBelowAverage 1 xlEqualAboveAverage 2 xlEqualBelowAverage 3
xlConditionValueNone -1 xlConditionValueNumber 0 xlConditionValueLowestValue 1 xlConditionValueHighestValue 2 xlConditionValuePercent 3 xlConditionValueFormula 4 xlConditionValuePercentile 5
xlValidateInputOnly 0 xlValidateWholeNumber 1 xlValidateDecimal 2 xlValidateList 3 xlValidateDate 4 xlValidateTime 5 xlValidateTextLength 6 xlValidateCustom 7 xlValidAlertStop 1 xlValidAlertWarning 2 xlValidAlertInformation 3 xlInputOnly 0 xlIMEModeNoControl 0
xlColumnClustered 51 xlColumnStacked 52 xlColumnStacked100 53 xl3DColumnClustered 54 xl3DColumn -4100 xlBarClustered 57 xlBarStacked 58 xlBarStacked100 59 xl3DBarClustered 60 xlLine 4 xlLineStacked 63 xlLineStacked100 64 xlLineMarkers 65 xlLineMarkersStacked 66 xl3DLine -4101 xlPie 5 xl3DPie -4102 xlPieExploded 69 xlPieOfPie 68 xlBarOfPie 71 xlXYScatter -4169 xlXYScatterLines 74 xlXYScatterLinesNoMarkers 75 xlXYScatterSmooth 72 xlXYScatterSmoothNoMarkers 73 xlArea 1 xlAreaStacked 76 xlAreaStacked100 77 xl3DArea -4098 xlDoughnut -4120 xlDoughnutExploded 80 xlRadar -4151 xlRadarMarkers 81 xlRadarFilled 82 xlSurface 83 xlBubble 15 xlStockHLC 88 xlStockOHLC 89 xlHistogram 118 xlPareto 122 xlBoxwhisker 121 xlWaterfall 119 xlFunnel 123 xlTreemap 117 xlSunburst 120
xlCategory 1 xlValue 2 xlSeriesAxis 3 xlPrimary 1 xlSecondary 2
xlLegendPositionBottom -4107 xlLegendPositionLeft -4131 xlLegendPositionRight -4152 xlLegendPositionTop -4160 xlLegendPositionCorner 2
xlLabelPositionCenter -4108 xlLabelPositionAbove 0 xlLabelPositionBelow 1 xlLabelPositionOutsideEnd 2 xlLabelPositionInsideEnd 3 xlLabelPositionInsideBase 4
xlMarkerStyleNone -4142 xlMarkerStyleAutomatic -4105 xlMarkerStyleCircle 8 xlMarkerStyleSquare 1 xlMarkerStyleDiamond 2 xlMarkerStyleTriangle 3
xlDataBarFillSolid 0 xlDataBarFillGradient 1 xlDataBarBorderNone 0 xlDataBarBorderSolid 1 xlDataBarAxisAutomatic 0 xlDataBarAxisMidpoint 1 xlDataBarAxisNone 2 xlConditionValueAutomaticMin 6 xlConditionValueAutomaticMax 7 xlPolynomial 3 xlLogarithmic -4133 xlExponential 5 xlPower 4 xlMovingAvg 6 xlDataLabelsShowValue 2 xlDataLabelsShowPercent 3 xlDataLabelsShowLabel 4 xlDataLabelsShowNone -4142
xlLocationAsNewSheet 1 xlLocationAsObject 2
xlPortrait 1 xlLandscape 2 xlPaperA4 9 xlPaperA3 8 xlPaperA5 11 xlPaperB4 12 xlPaperB5 13 xlPaperLetter 1 xlPaperLegal 5 xlPaperTabloid 3 xlDownThenOver 1 xlOverThenDown 2 xlPageBreakAutomatic -4105 xlPageBreakManual -4135 xlPageBreakNone -4142
xlSrcRange 1 xlSrcExternal 0 xlSrcQuery 3 xlTotalsCalculationNone 0 xlTotalsCalculationSum 1 xlTotalsCalculationAverage 2 xlTotalsCalculationCount 3 xlTotalsCalculationCountNums 4 xlTotalsCalculationMin 5 xlTotalsCalculationMax 6 xlTotalsCalculationStdDev 7 xlTotalsCalculationVar 8 xlTotalsCalculationCustom 9
xlSum -4157 xlCount -4112 xlAverage -4106 xlMax -4136 xlMin -4139 xlProduct -4149 xlCountNums -4113 xlStDev -4155 xlStDevP -4156 xlVar -4164 xlVarP -4165
xlSummaryAbove 0 xlSummaryBelow 1 xlSummaryOnLeft -4131 xlSummaryOnRight -4152
xlDatabase 1 xlRowField 1 xlColumnField 2 xlPageField 3 xlDataField 4 xlHidden 0
xlCopy 1 xlCut 2 xlNormalView 1 xlPageBreakPreview 2 xlPageLayoutView 3 xlMaximized -4137 xlMinimized -4140 xlNormal -4143 xlWorkbookNormal -4143
xlOpenXMLWorkbook 51 xlOpenXMLWorkbookMacroEnabled 52 xlExcel12 50 xlExcel8 56 xlCSV 6 xlCSVUTF8 62 xlTypePDF 0 xlTypeXPS 1 xlCurrentPlatformText -4158 xlTextWindows 20
xlThemeColorDark1 1 xlThemeColorLight1 2 xlThemeColorDark2 3 xlThemeColorLight2 4 xlThemeColorAccent1 5 xlThemeColorAccent2 6 xlThemeColorAccent3 7 xlThemeColorAccent4 8 xlThemeColorAccent5 9 xlThemeColorAccent6 10 xlThemeColorHyperlink 11 xlThemeColorFollowedHyperlink 12
xlMove 2 xlMoveAndSize 1 xlFreeFloating 3 xlNoSelection -4142 xlNoRestrictions 0 xlUnlockedCells 1 xlDefault -4143 xlWait 2 xlNorthwestArrow 1 xlIBeam 3 xlPrompt 0 xlConstant 1 xlScreen 1 xlPrinter 2 xlPicture -4147 xlBitmap 2 xlOn 1 xlOff -4146 xlMixed 2 xlButtonControl 0 xlCheckBox 1 xlDropDown 2 xlEditBox 3 xlGroupBox 4 xlLabel 5 xlListBox 6 xlOptionButton 7 xlScrollBar 8 xlSpinner 9
xlMacro 2 xlFunction 1 xlUpdateLinksNever 2 xlUpdateLinksAlways 3 xlAllChanges 2 xlMinusValues 3 xlPlusValues 2 xlFixedValue 1 xlPercent 2 xlStDevErr 4
xlSourceRange 4 xlCSVWindows 23 xlUserResolution 1 xlLocalSessionChanges 2 xlNoChange 1 xlExclusive 3 xlShared 2 xl3Arrows 1 xl3ArrowsGray 2 xl3Flags 3 xl3TrafficLights1 4 xl3TrafficLights2 5 xl3Signs 6 xl3Symbols 7 xl3Symbols2 8 xl4Arrows 9 xl4ArrowsGray 10 xl4RedToBlack 11 xl4CRV 12 xl4TrafficLights 13 xl5Arrows 14 xl5ArrowsGray 15 xl5CRV 16 xl5Quarters 17";

const MSO: &str = "
vbext_ct_StdModule 1 vbext_ct_ClassModule 2 vbext_ct_MSForm 3 vbext_ct_Document 100 vbext_pk_Proc 0 vbext_pk_Let 1 vbext_pk_Set 2 vbext_pk_Get 3 vbext_pp_none 0 vbext_pp_locked 1
msoTrue -1 msoFalse 0 msoCTrue 1 msoTriStateMixed -2 msoTriStateToggle -3
msoShapeRectangle 1 msoShapeParallelogram 2 msoShapeTrapezoid 3 msoShapeDiamond 4 msoShapeRoundedRectangle 5 msoShapeOctagon 6 msoShapeIsoscelesTriangle 7 msoShapeRightTriangle 8 msoShapeOval 9 msoShapeHexagon 10 msoShapeCross 11 msoShapeRegularPentagon 12 msoShapeCan 13 msoShapeCube 14 msoShapeBevel 15 msoShapeFoldedCorner 16 msoShapeSmileyFace 17 msoShapeDonut 18 msoShapeNoSymbol 19 msoShapeBlockArc 20 msoShapeHeart 21 msoShapeLightningBolt 22 msoShapeSun 23 msoShapeMoon 24 msoShapeArc 25 msoShapeDoubleBracket 26 msoShapeDoubleBrace 27 msoShapePlaque 28 msoShapeLeftBracket 29 msoShapeRightBracket 30 msoShapeLeftBrace 31 msoShapeRightBrace 32 msoShapeRightArrow 33 msoShapeLeftArrow 34 msoShapeUpArrow 35 msoShapeDownArrow 36 msoShapeLeftRightArrow 37 msoShapeUpDownArrow 38 msoShapeQuadArrow 39 msoShapeLeftRightUpArrow 40 msoShapeBentArrow 41 msoShapeUTurnArrow 42 msoShapeCurvedRightArrow 45 msoShapeCurvedLeftArrow 46 msoShapeCurvedUpArrow 47 msoShapeCurvedDownArrow 48 msoShapeStripedRightArrow 49 msoShapeNotchedRightArrow 50 msoShapePentagon 51 msoShapeChevron 52
msoShapeFlowchartProcess 61 msoShapeFlowchartAlternateProcess 62 msoShapeFlowchartDecision 63 msoShapeFlowchartData 64 msoShapeFlowchartPredefinedProcess 65 msoShapeFlowchartInternalStorage 66 msoShapeFlowchartDocument 67 msoShapeFlowchartMultidocument 68 msoShapeFlowchartTerminator 69 msoShapeFlowchartPreparation 70 msoShapeFlowchartManualInput 71 msoShapeFlowchartManualOperation 72 msoShapeFlowchartConnector 73
msoShapeExplosion1 89 msoShapeExplosion2 90 msoShape4pointStar 91 msoShape5pointStar 92 msoShape8pointStar 93 msoShape16pointStar 94 msoShape24pointStar 95 msoShape32pointStar 96 msoShapeUpRibbon 97 msoShapeDownRibbon 98 msoShapeWave 103 msoShapeDoubleWave 104 msoShapeRectangularCallout 105 msoShapeRoundedRectangularCallout 106 msoShapeOvalCallout 107 msoShapeCloudCallout 108 msoShape6pointStar 147 msoShapeCloud 179 msoShapeMixed -2
msoTextOrientationHorizontal 1 msoTextOrientationVertical 5 msoTextOrientationUpward 2 msoTextOrientationDownward 3
msoLineSolid 1 msoLineSquareDot 2 msoLineRoundDot 3 msoLineDash 4 msoLineDashDot 5 msoLineDashDotDot 6 msoLineLongDash 7 msoLineLongDashDot 8 msoLineSysDash 10 msoLineSysDot 11
msoConnectorStraight 1 msoConnectorElbow 2 msoConnectorCurve 3
msoArrowheadNone 1 msoArrowheadTriangle 2 msoArrowheadOpen 3 msoArrowheadStealth 4 msoArrowheadDiamond 5 msoArrowheadOval 6
msoAnchorTop 1 msoAnchorTopBaseline 2 msoAnchorMiddle 3 msoAnchorBottom 4 msoAnchorCenter 2
msoAlignLeft 1 msoAlignCenter 2 msoAlignRight 3 msoAlignJustify 4 msoAlignDistribute 5 msoAlignLefts 0 msoAlignCenters 1 msoAlignRights 2 msoAlignTops 3 msoAlignMiddles 4 msoAlignBottoms 5 msoDistributeHorizontally 0 msoDistributeVertically 1
msoAutoShape 1 msoCallout 2 msoChart 3 msoComment 4 msoFreeform 5 msoGroup 6 msoEmbeddedOLEObject 7 wdInlineShapeEmbeddedOLEObject 1 wdInlineShapePicture 3 wdInlineShapeLinkedPicture 4 wdInlineShapeChart 12 msoFormControl 8 msoLine 9 msoLinkedPicture 11 msoPicture 13 msoPlaceholder 14 msoTextEffect 15 msoMedia 16 msoTextBox 17 msoTable 19 msoDiagram 21 msoInk 22 msoSmartArt 24
msoBringToFront 0 msoSendToBack 1 msoBringForward 2 msoSendBackward 3 msoFlipHorizontal 0 msoFlipVertical 1 msoScaleFromTopLeft 0 msoScaleFromMiddle 1 msoScaleFromBottomRight 2
msoAutoSizeNone 0 msoAutoSizeShapeToFitText 1 msoAutoSizeTextToFitShape 2 msoUnderlineNone 0 msoUnderlineSingleLine 2 msoNoUnderline 0
msoFillSolid 1 msoFillGradient 3 msoFillPicture 6 msoGradientHorizontal 1 msoGradientVertical 2 msoGradientDiagonalUp 3 msoGradientDiagonalDown 4 msoGradientFromCorner 5 msoGradientFromCenter 7
msoThemeColorDark1 1 msoThemeColorLight1 2 msoThemeColorDark2 3 msoThemeColorLight2 4 msoThemeColorAccent1 5 msoThemeColorAccent2 6 msoThemeColorAccent3 7 msoThemeColorAccent4 8 msoThemeColorAccent5 9 msoThemeColorAccent6 10 msoThemeColorHyperlink 11 msoThemeColorFollowedHyperlink 12 msoThemeColorText1 13 msoThemeColorBackground1 14 msoThemeColorText2 15 msoThemeColorBackground2 16
msoFileDialogOpen 1 msoFileDialogSaveAs 2 msoFileDialogFilePicker 3 msoFileDialogFolderPicker 4 msoAutomationSecurityForceDisable 3 msoAutomationSecurityLow 1 msoAutomationSecurityByUI 2 msoElementChartTitleAboveChart 2 msoElementChartTitleNone 0 msoElementLegendBottom 104 msoElementLegendRight 101 msoElementLegendNone 100 msoElementLegendTop 102 msoElementLegendLeft 103";

const WD: &str = "
wdCharacter 1 wdWord 2 wdSentence 3 wdParagraph 4 wdLine 5 wdStory 6 wdScreen 7 wdSection 8 wdColumn 9 wdRow 10 wdWindow 11 wdCell 12 wdCharacterFormatting 13 wdParagraphFormatting 14 wdTable 15 wdItem 16
wdMove 0 wdExtend 1 wdCollapseStart 1 wdCollapseEnd 0 wdBackward -1073741823 wdForward 1073741823
wdFindStop 0 wdFindContinue 1 wdFindAsk 2 wdReplaceNone 0 wdReplaceOne 1 wdReplaceAll 2
wdAlignParagraphLeft 0 wdAlignParagraphCenter 1 wdAlignParagraphRight 2 wdAlignParagraphJustify 3 wdAlignParagraphDistribute 4
wdUnderlineNone 0 wdUnderlineSingle 1 wdUnderlineWords 2 wdUnderlineDouble 3 wdUnderlineDotted 4 wdUnderlineThick 6 wdUnderlineDash 7 wdUnderlineDotDash 9 wdUnderlineDotDotDash 10 wdUnderlineWavy 11
wdColorAutomatic -16777216 wdColorBlack 0 wdColorWhite 16777215 wdColorRed 255 wdColorBlue 16711680 wdColorGreen 32768 wdColorBrightGreen 65280 wdColorYellow 65535 wdColorOrange 26367 wdColorGray50 8421504 wdColorGray25 12632256 wdColorDarkBlue 8388608 wdColorDarkRed 128 wdColorViolet 8388736 wdColorPink 16711935 wdColorTurquoise 16776960 wdColorTeal 8421376 wdColorGold 52479 wdColorLightBlue 16737843 wdColorSkyBlue 16763904 wdColorGray10 15132390 wdColorGray15 14277081 wdColorGray20 13421772 wdColorGray05 15987699
wdAuto 0 wdBlack 1 wdBlue 2 wdTurquoise 3 wdBrightGreen 4 wdPink 5 wdRed 6 wdYellow 7 wdWhite 8 wdDarkBlue 9 wdTeal 10 wdGreen 11 wdViolet 12 wdDarkRed 13 wdDarkYellow 14 wdGray50 15 wdGray25 16 wdNoHighlight 0 wdByAuthor -1
wdStyleNormal -1 wdStyleHeading1 -2 wdStyleHeading2 -3 wdStyleHeading3 -4 wdStyleHeading4 -5 wdStyleHeading5 -6 wdStyleHeading6 -7 wdStyleTitle -63 wdStyleSubtitle -75 wdStyleQuote -181 wdStyleIntenseQuote -182 wdStyleCaption -35 wdStyleListBullet -49 wdStyleListNumber -50 wdStyleListParagraph -180 wdStyleBodyText -67 wdStyleHyperlink -86 wdStyleStrong -88 wdStyleEmphasis -89 wdStyleHeader -32 wdStyleFooter -33
wdSectionBreakNextPage 2 wdSectionBreakContinuous 3 wdSectionBreakEvenPage 4 wdSectionBreakOddPage 5 wdLineBreak 6 wdPageBreak 7 wdColumnBreak 8
wdLineSpaceSingle 0 wdLineSpace1pt5 1 wdLineSpaceDouble 2 wdLineSpaceAtLeast 3 wdLineSpaceExactly 4 wdLineSpaceMultiple 5
wdNumberOfPagesInDocument 4 wdActiveEndPageNumber 3 wdActiveEndAdjustedPageNumber 1 wdFirstCharacterLineNumber 10 wdWithInTable 12 wdStartOfRangeRowNumber 13 wdStartOfRangeColumnNumber 16 wdMaximumNumberOfRows 15 wdMaximumNumberOfColumns 18
wdStatisticWords 0 wdStatisticLines 1 wdStatisticPages 2 wdStatisticCharacters 3 wdStatisticParagraphs 4 wdStatisticCharactersWithSpaces 5
wdMainTextStory 1 wdHeaderFooterPrimary 1 wdHeaderFooterFirstPage 2 wdHeaderFooterEvenPages 3
wdOrientPortrait 0 wdOrientLandscape 1 wdPaperA4 7 wdPaperLetter 2 wdPaperLegal 4 wdPaperA3 6 wdPaperA5 9 wdPaperB5 12
wdAutoFitFixed 0 wdAutoFitContent 1 wdAutoFitWindow 2 wdWord8TableBehavior 0 wdWord9TableBehavior 1 wdAlignRowLeft 0 wdAlignRowCenter 1 wdAlignRowRight 2 wdCellAlignVerticalTop 0 wdCellAlignVerticalCenter 1 wdCellAlignVerticalBottom 3
wdLineStyleNone 0 wdLineStyleSingle 1 wdLineStyleDot 2 wdLineStyleDashSmallGap 3 wdLineStyleDashLargeGap 4 wdLineStyleDashDot 5 wdLineStyleDashDotDot 6 wdLineStyleDouble 7 wdLineWidth025pt 2 wdLineWidth050pt 4 wdLineWidth075pt 6 wdLineWidth100pt 8 wdLineWidth150pt 12 wdLineWidth225pt 18 wdLineWidth300pt 24 wdLineWidth450pt 36 wdLineWidth600pt 48
wdSendToNewDocument 0 wdSendToPrinter 1 wdSendToEmail 2 wdSendToFax 3 wdMailFormatPlainText 0 wdMailFormatHTML 1 wdBorderTop -1 wdBorderLeft -2 wdBorderBottom -3 wdBorderRight -4 wdBorderHorizontal -5 wdBorderVertical -6
wdSelectionNormal 2 wdSelectionIP 1 wdNoSelection 0 wdLowerCase 0 wdUpperCase 1 wdTitleWord 2 wdTitleSentence 4 wdToggleCase 5 wdNextCase -1
wdListNoNumbering 0 wdListBullet 2 wdListSimpleNumbering 3 wdListOutlineNumbering 4 wdBulletGallery 1 wdNumberGallery 2 wdOutlineNumberGallery 3 wdListApplyToWholeList 0 wdListApplyToSelection 2 wdWord10ListBehavior 2
wdGoToBookmark -1 wdGoToPage 1 wdGoToSection 0 wdGoToLine 3 wdGoToTable 2 wdGoToHeading 11 wdGoToFirst 1 wdGoToLast -1 wdGoToNext 2 wdGoToPrevious 3 wdGoToAbsolute 1
wdDoNotSaveChanges 0 wdSaveChanges -1 wdPromptToSaveChanges -2 wdFormatDocument 0 wdFormatXMLDocument 12 wdFormatXMLDocumentMacroEnabled 13 wdFormatPDF 17 wdFormatText 2 wdExportFormatPDF 17 wdToggle 9999998 wdUndefined 9999999 wdSeparateByTabs 1 wdSeparateByCommas 2 wdSeparateByParagraphs 0 wdDialogFileOpen 80
wdDeleteCellsShiftLeft 0 wdDeleteCellsShiftUp 1 wdDeleteCellsEntireRow 2 wdDeleteCellsEntireColumn 3 wdAdjustNone 0 wdSortByName 0 wdSortOrderAscending 0 wdSortOrderDescending 1 wdSortFieldAlphanumeric 0 wdSortFieldNumeric 1 wdSortFieldDate 2 wdAlertsNone 0 wdAlertsAll -1 wdPropertyTitle 1 wdPropertySubject 2 wdPropertyAuthor 3 wdPropertyKeywords 4 wdPropertyComments 5 wdFieldEmpty -1 wdFieldDate 31 wdFieldPage 33 wdFieldNumPages 26 wdFieldTime 32 wdPrintView 3 wdNormalView 1 wdTexture10Percent 100 wdTextureNone 0 wdPreferredWidthPercent 2 wdPreferredWidthPoints 3 wdPreferredWidthAuto 1 wdRowHeightAuto 0 wdRowHeightAtLeast 1 wdRowHeightExactly 2";

const PP: &str = "
ppLayoutTitle 1 ppLayoutText 2 ppLayoutTwoColumnText 3 ppLayoutTable 4 ppLayoutTextAndChart 5 ppLayoutChart 8 ppLayoutTitleOnly 11 ppLayoutBlank 12 ppLayoutObject 16 ppLayoutTwoObjects 29 ppLayoutCustom 32 ppLayoutSectionHeader 33 ppLayoutComparison 34 ppLayoutContentWithCaption 35 ppLayoutPictureWithCaption 36
ppAlignLeft 1 ppAlignCenter 2 ppAlignRight 3 ppAlignJustify 4 ppAlignDistribute 5
ppBulletNone 0 ppBulletUnnumbered 1 ppBulletNumbered 2 ppBulletPicture 3 ppBulletMixed -2 ppBulletArabicPeriod 3 ppBulletArabicParenRight 2 ppBulletAlphaLCPeriod 0 ppBulletAlphaUCPeriod 1 ppBulletRomanLCPeriod 6 ppBulletRomanUCPeriod 7 ppBulletCircleNumDBPlain 18
ppAutoSizeNone 0 ppAutoSizeShapeToFitText 1 ppAutoSizeMixed -2
ppPlaceholderTitle 1 ppPlaceholderBody 2 ppPlaceholderCenterTitle 3 ppPlaceholderSubtitle 4 ppPlaceholderDate 16 ppPlaceholderSlideNumber 13 ppPlaceholderFooter 15 ppPlaceholderObject 7 ppPlaceholderChart 8 ppPlaceholderTable 12 ppPlaceholderPicture 18
ppMouseClick 1 ppMouseOver 2 ppActionNone 0 ppActionNextSlide 1 ppActionPreviousSlide 2 ppActionFirstSlide 3 ppActionLastSlide 4 ppActionHyperlink 7 ppActionRunMacro 8
ppEffectNone 0 ppEffectCut 257 ppEffectFade 1793 ppEffectFadeSmoothly 3849 ppEffectPushLeft 3853 ppEffectPushRight 3854 ppEffectPushUp 3855 ppEffectPushDown 3852 ppEffectWipeLeft 2817 ppEffectWipeUp 2818 ppEffectWipeRight 2819 ppEffectWipeDown 2820 ppEffectSplitVerticalOut 3587 ppEffectDissolve 1537 ppEffectRandomBarsHorizontal 2305 ppEffectCoverLeft 1281 ppEffectCoverUp 1282 ppEffectCoverRight 1283 ppEffectCoverDown 1284 ppEffectUncoverLeft 2049
ppSlideSizeOnScreen 1 ppSlideSizeLetterPaper 2 ppSlideSizeA4Paper 3 ppSlideSizeCustom 7 ppSlideSizeOnScreen16x9 15
ppSelectionNone 0 ppSelectionSlides 1 ppSelectionShapes 2 ppSelectionText 3 ppViewNormal 9 ppViewSlide 1 ppViewSlideSorter 7 ppViewNotesPage 5 ppTransitionSpeedSlow 1 ppTransitionSpeedMedium 2 ppTransitionSpeedFast 3 ppCaseUpper 3 ppCaseLower 2 ppCaseSentence 1 ppCaseTitle 4 ppCaseToggle 5 ppSaveAsDefault 11 ppSaveAsPDF 32 ppSaveAsOpenXMLPresentation 24 ppSaveAsOpenXMLPresentationMacroEnabled 25 ppBorderTop 1 ppBorderLeft 2 ppBorderBottom 3 ppBorderRight 4 ppForeground 2 ppBackground 1 ppTitle 4 ppFill 5 ppAccent1 6 ppAccent2 7 ppAccent3 8 ppShadow 3 ppPasteDefault 0";

/// The rarer ones.
const MORE: &str = include_str!("consts.txt");

/// A constant by its lower-case name.
pub fn get(name: &str) -> Option<i32> {
    static ALL: OnceLock<HashMap<String, i32>> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut m = HashMap::new();
        for list in [MORE, XL, MSO, WD, PP] {
            let mut words = list.split_ascii_whitespace();
            while let (Some(name), Some(n)) = (words.next(), words.next()) {
                if let Ok(n) = n.parse() {
                    m.insert(name.to_lowercase(), n);
                }
            }
        }
        m
    })
    .get(name)
    .copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_name_has_a_number() {
        let mut seen = HashMap::new();
        for list in [XL, MSO, WD, PP, MORE] {
            let words: Vec<&str> = list.split_ascii_whitespace().collect();
            assert_eq!(words.len() % 2, 0);
            for p in words.chunks(2) {
                assert!(p[0].starts_with(|c: char| c.is_ascii_lowercase()) && p[1].parse::<i32>().is_ok(), "{p:?}");
                assert_eq!(*seen.entry(p[0].to_lowercase()).or_insert(p[1]), p[1], "{p:?}");
            }
        }
        assert_eq!(get("xlup"), Some(-4162));
        assert_eq!(get("msotrue"), Some(-1));
        assert_eq!(get("nothing"), None);
    }
}
